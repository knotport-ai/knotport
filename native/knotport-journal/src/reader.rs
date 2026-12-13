use crate::schema::{apply_reader_pragmas, JournalError};
use r2d2::Pool;
use r2d2_sqlite::SqliteConnectionManager;
use rusqlite::{params, OpenFlags};
use std::io::Write;
use std::path::Path;
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct PageQuery {
    pub session_id: String,
    pub epoch: String,
    /// Exclusive lower bound on `ordinal` (pass `None` for the first page).
    pub after_ordinal: Option<i64>,
    pub limit: usize,
}

#[derive(Debug, Clone)]
pub struct JsonPageBytes {
    /// Complete valid UTF-8 JSON object containing raw item `payload_json` slices without double
    /// parse/re-serialization: `{"sessionId":...,"epoch":...,"nextCursor":...,"hasMore":...,"items":[...]}`.
    pub json_bytes: Vec<u8>,
    pub item_count: usize,
    pub next_cursor: Option<i64>,
    pub has_more: bool,
}

/// Concurrent WAL read pool returning raw UTF-8 JSON byte streams directly from SQLite.
#[derive(Clone)]
pub struct JournalReadPool {
    pool: Pool<SqliteConnectionManager>,
}

impl JournalReadPool {
    pub fn open(db_path: &Path, max_size: u32) -> Result<Self, JournalError> {
        let manager = SqliteConnectionManager::file(db_path)
            .with_flags(OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
            .with_init(|conn| {
                apply_reader_pragmas(conn).map_err(|err| match err {
                    JournalError::Sqlite(e) => e,
                    other => rusqlite::Error::ToSqlConversionFailure(Box::new(other)),
                })
            });

        let pool = Pool::builder()
            .max_size(max_size.max(2))
            .min_idle(Some(1))
            .idle_timeout(Some(Duration::from_secs(60)))
            .build(manager)?;

        Ok(Self { pool })
    }

    /// Streams a paginated window of `journal_items` directly into a UTF-8 JSON byte buffer,
    /// splicing each row's stored `payload_json` bytes verbatim (zero JSON decode/re-encode).
    pub fn read_items_page_json_bytes(&self, query: &PageQuery) -> Result<JsonPageBytes, JournalError> {
        let conn = self.pool.get()?;
        let fetch_limit = (query.limit.max(1) + 1) as i64;
        let after = query.after_ordinal.unwrap_or(i64::MIN);

        let mut stmt = conn.prepare_cached(
            r#"
            SELECT ordinal, item_id, revision, sequence, payload_json
            FROM journal_items
            WHERE session_id = ?1 AND epoch = ?2 AND hidden = 0 AND ordinal > ?3
            ORDER BY ordinal ASC
            LIMIT ?4
            "#,
        )?;

        let mut rows = stmt.query(params![query.session_id, query.epoch, after, fetch_limit])?;

        // Build items array buffer directly from raw SQLite UTF-8 payload_json bytes.
        let mut items_buf = Vec::with_capacity(query.limit.min(1024) * 512);
        items_buf.push(b'[');
        let mut count = 0usize;
        let mut last_ordinal: Option<i64> = None;
        let mut has_more = false;

        while let Some(row) = rows.next()? {
            if count == query.limit.max(1) {
                has_more = true;
                break;
            }
            let ordinal: i64 = row.get(0)?;
            let item_id = row.get_ref(1)?.as_str()?;
            let revision: i64 = row.get(2)?;
            let sequence: i64 = row.get(3)?;
            let payload_raw = row.get_ref(4)?.as_str()?;

            if count > 0 {
                items_buf.push(b',');
            }
            items_buf.extend_from_slice(br#"{"ordinal":"#);
            let _ = write!(items_buf, "{ordinal}");
            items_buf.extend_from_slice(br#","itemId":"#);
            write_json_escaped_str(&mut items_buf, item_id);
            items_buf.extend_from_slice(br#","revision":"#);
            let _ = write!(items_buf, "{revision}");
            items_buf.extend_from_slice(br#","sequence":"#);
            let _ = write!(items_buf, "{sequence}");
            items_buf.extend_from_slice(br#","payload":"#);
            // Splice raw UTF-8 JSON bytes directly without parsing or re-serializing.
            items_buf.extend_from_slice(payload_raw.as_bytes());
            items_buf.push(b'}');

            count += 1;
            last_ordinal = Some(ordinal);
        }
        items_buf.push(b']');

        let mut out = Vec::with_capacity(items_buf.len() + 128);
        out.extend_from_slice(br#"{"sessionId":"#);
        write_json_escaped_str(&mut out, &query.session_id);
        out.extend_from_slice(br#","epoch":"#);
        write_json_escaped_str(&mut out, &query.epoch);
        out.extend_from_slice(br#","nextCursor":"#);
        match last_ordinal.filter(|_| has_more) {
            Some(c) => {
                let _ = write!(out, "{c}");
            }
            None => out.extend_from_slice(b"null"),
        }
        out.extend_from_slice(br#","hasMore":"#);
        out.extend_from_slice(if has_more { b"true" } else { b"false" });
        out.extend_from_slice(br#","items":"#);
        out.extend_from_slice(&items_buf);
        out.push(b'}');

        Ok(JsonPageBytes {
            json_bytes: out,
            item_count: count,
            next_cursor: last_ordinal.filter(|_| has_more),
            has_more,
        })
    }

    pub fn count_session_items(&self, session_id: &str, epoch: &str) -> Result<i64, JournalError> {
        let conn = self.pool.get()?;
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM journal_items WHERE session_id = ?1 AND epoch = ?2",
            params![session_id, epoch],
            |row| row.get(0),
        )?;
        Ok(count)
    }

    pub fn total_item_rows(&self) -> Result<i64, JournalError> {
        let conn = self.pool.get()?;
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM journal_items", [], |row| row.get(0))?;
        Ok(count)
    }

    /// Reads an arbitrary pragma string value from a pooled read connection (for tests/diagnostics).
    pub fn read_pragma_string(&self, pragma: &str) -> Result<String, JournalError> {
        let conn = self.pool.get()?;
        let val: String = conn.pragma_query_value(None, pragma, |row| {
            let v = row.get_ref(0)?;
            Ok(match v {
                rusqlite::types::ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
                rusqlite::types::ValueRef::Integer(i) => i.to_string(),
                rusqlite::types::ValueRef::Real(r) => r.to_string(),
                _ => String::new(),
            })
        })?;
        Ok(val)
    }
}

fn write_json_escaped_str(buf: &mut Vec<u8>, s: &str) {
    buf.push(b'"');
    for ch in s.chars() {
        match ch {
            '"' => buf.extend_from_slice(br#"\""#),
            '\\' => buf.extend_from_slice(br#"\\"#),
            '\n' => buf.extend_from_slice(br#"\n"#),
            '\r' => buf.extend_from_slice(br#"\r"#),
            '\t' => buf.extend_from_slice(br#"\t"#),
            c if (c as u32) < 0x20 => {
                let _ = write!(buf, "\\u{:04x}", c as u32);
            }
            c => {
                let mut tmp = [0u8; 4];
                buf.extend_from_slice(c.encode_utf8(&mut tmp).as_bytes());
            }
        }
    }
    buf.push(b'"');
}
