use knotport_journal::{
    JournalItemWrite, JournalStore, PageQuery, WriteCommand, JOURNAL_DOMAIN_SCHEMA_VERSION,
};
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::collections::BTreeSet;
use std::sync::{Arc, Barrier};
use std::thread;
use tempfile::TempDir;

#[test]
fn schema_and_wal_pragmas_match_agent_session_domain_db() {
    let dir = TempDir::new().expect("tempdir");
    let db_path = dir.path().join("agent-session-domain.db");
    let store = JournalStore::open(&db_path, 4).expect("open store");

    // Verify WAL mode and performance PRAGMAs via read pool.
    assert_eq!(
        store
            .readers()
            .read_pragma_string("journal_mode")
            .unwrap()
            .to_ascii_lowercase(),
        "wal"
    );
    assert_eq!(
        store.readers().read_pragma_string("user_version").unwrap(),
        JOURNAL_DOMAIN_SCHEMA_VERSION.to_string()
    );
    assert_eq!(
        store.readers().read_pragma_string("temp_store").unwrap(),
        "2" // MEMORY
    );
    // Pinned budgets: 8 MiB per reader, 16 MiB writer (the Node journal's writer budget).
    assert_eq!(
        store.readers().read_pragma_string("cache_size").unwrap(),
        "-8192"
    );
    let writer_conn = Connection::open(dir.path().join("writer-pragmas.db")).unwrap();
    knotport_journal::schema::apply_writer_pragmas(&writer_conn, true).unwrap();
    let writer_cache: i64 = writer_conn
        .pragma_query_value(None, "cache_size", |row| row.get(0))
        .unwrap();
    assert_eq!(writer_cache, -16384);
    assert_eq!(
        store.readers().read_pragma_string("busy_timeout").unwrap(),
        "5000"
    );

    // Inspect created tables directly on the temp db.
    let conn = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let mut stmt = conn
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .unwrap();
    let tables: BTreeSet<String> = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();

    for required in [
        "agent_session_records",
        "agent_session_operations",
        "agent_session_tabs",
        "agent_session_store_meta",
        "agent_session_command_receipts",
        "agent_session_attachment_claims",
        "journal_chat_state",
        "journal_items",
        "journal_events",
        "journal_submission_attempts",
        "journal_send_receipts",
        "journal_queue_cards",
        "journal_edit_leases",
        "journal_outline_cache",
        "journal_text_tail",
        "journal_delivered_prompts",
        "journal_prompt_backfill",
        "journal_connector_replies",
        "journal_rewind_checkpoints",
        "pr_chat_actions",
        "pr_check_events",
    ] {
        assert!(
            tables.contains(required),
            "missing required domain table `{required}`"
        );
    }

    // Verify additive columns exist on journal_items.
    let mut col_stmt = conn
        .prepare("SELECT name FROM pragma_table_info('journal_items')")
        .unwrap();
    let cols: BTreeSet<String> = col_stmt
        .query_map([], |row| row.get::<_, String>(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    for additive in [
        "output_blob",
        "wire_blob",
        "item_owner_json",
        "wire_version",
    ] {
        assert!(
            cols.contains(additive),
            "missing additive column `{additive}`"
        );
    }

    // Verify PRAGMA integrity_check passes.
    let integrity: String = conn
        .pragma_query_value(None, "integrity_check", |r| r.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");

    store.close();
}

#[test]
fn zero_sqlite_busy_under_1_25_50_concurrent_writers_and_readers() {
    for concurrency in [1usize, 25, 50] {
        let dir = TempDir::new().expect("tempdir");
        let db_path = dir.path().join("agent-session-domain.db");
        let store = Arc::new(JournalStore::open(&db_path, 8).expect("open store"));

        let writes_per_session = 8usize;
        let reader_threads = 4usize;
        let barrier = Arc::new(Barrier::new(concurrency + reader_threads));

        let mut handles = Vec::new();
        for s_idx in 0..concurrency {
            let store = store.clone();
            let barrier = barrier.clone();
            handles.push(thread::spawn(move || {
                barrier.wait();
                let session_id = format!("session-{concurrency}-{s_idx}");
                for step_idx in 0..writes_per_session {
                    let urgent = s_idx == 0;
                    let cmd = WriteCommand {
                        session_id: session_id.clone(),
                        workspace_id: "ws-parity".into(),
                        epoch: "epoch-1".into(),
                        urgent,
                        saved_at: 1_700_000_000_000 + step_idx as i64,
                        steps: vec![JournalItemWrite {
                            item_id: format!("item-{s_idx}-{step_idx}"),
                            ordinal: step_idx as i64,
                            revision: 1,
                            sequence: step_idx as i64 + 1,
                            sequence_index: 0,
                            owner_fence: 1,
                            kind: Some("message".into()),
                            message_role: Some("assistant".into()),
                            payload_json: format!(
                                r#"{{"kind":"message","role":"assistant","text":"payload-{s_idx}-{step_idx}"}}"#
                            ),
                            wire_json: None,
                        }],
                    };
                    store
                        .write(cmd)
                        .expect("concurrent writer must never fail with SQLITE_BUSY");
                }
            }));
        }

        // Concurrent WAL readers running while writers hammer the single writer thread.
        for r_idx in 0..reader_threads {
            let store = store.clone();
            let barrier = barrier.clone();
            handles.push(thread::spawn(move || {
                barrier.wait();
                for iter in 0..20 {
                    let target_session =
                        format!("session-{concurrency}-{}", (r_idx + iter) % concurrency);
                    let page = store
                        .read_items_page_json_bytes(&PageQuery {
                            session_id: target_session,
                            epoch: "epoch-1".into(),
                            after_ordinal: None,
                            limit: 50,
                        })
                        .expect("WAL reader must never see SQLITE_BUSY");
                    let parsed: Value =
                        serde_json::from_slice(&page.json_bytes).expect("valid JSON page");
                    assert!(parsed["items"].is_array());
                }
            }));
        }

        for h in handles {
            h.join().expect("thread join");
        }

        let metrics = store.writer().metrics();
        assert_eq!(
            metrics.sqlite_busy_errors, 0,
            "expected zero SQLITE_BUSY under {concurrency} concurrent writers"
        );
        let expected_rows = (concurrency * writes_per_session) as i64;
        assert_eq!(
            store.readers().total_item_rows().unwrap(),
            expected_rows,
            "every concurrent write must be durably committed"
        );
        if concurrency >= 25 {
            assert!(
                metrics.batches_committed < metrics.requests_committed,
                "expected batch coalescing under {concurrency} concurrent writers (batches={}, reqs={})",
                metrics.batches_committed,
                metrics.requests_committed
            );
        }

        store.writer().request_checkpoint_truncate();
        let owned = Arc::try_unwrap(store).ok().expect("unique store ref");
        owned.close();
    }
}

#[test]
fn raw_utf8_json_byte_stream_pagination_matches_full_ordered_query() {
    let dir = TempDir::new().expect("tempdir");
    let db_path = dir.path().join("agent-session-domain.db");
    let store = JournalStore::open(&db_path, 4).expect("open store");

    let total_items = 137usize;
    let mut expected_payloads: Vec<Value> = Vec::with_capacity(total_items);
    for chunk_start in (0..total_items).step_by(20) {
        let end = (chunk_start + 20).min(total_items);
        let mut steps = Vec::new();
        for idx in chunk_start..end {
            let payload_str = format!(
                r#"{{"kind":"message","role":"assistant","idx":{idx},"unicode":"caf\u00e9-\u2603","quote":"a\"b\\c"}}"#
            );
            expected_payloads.push(serde_json::from_str(&payload_str).unwrap());
            steps.push(JournalItemWrite {
                item_id: format!("msg-\"id\"-{idx:04}"),
                ordinal: idx as i64 * 10,
                revision: 1,
                sequence: idx as i64 + 1,
                sequence_index: 0,
                owner_fence: 1,
                kind: Some("message".into()),
                message_role: Some("assistant".into()),
                payload_json: payload_str,
                wire_json: None,
            });
        }
        store
            .write(WriteCommand {
                session_id: "paginate-session".into(),
                workspace_id: "ws-1".into(),
                epoch: "e1".into(),
                urgent: false,
                saved_at: 1_700_000_000_000,
                steps,
            })
            .unwrap();
    }

    // Walk all pages using raw UTF-8 JSON byte stream with page size 17 (non-divisible).
    let mut collected_ordinals = Vec::new();
    let mut collected_payloads = Vec::new();
    let mut cursor: Option<i64> = None;
    let mut pages = 0usize;

    loop {
        let page = store
            .read_items_page_json_bytes(&PageQuery {
                session_id: "paginate-session".into(),
                epoch: "e1".into(),
                after_ordinal: cursor,
                limit: 17,
            })
            .unwrap();
        let parsed: Value = serde_json::from_slice(&page.json_bytes)
            .expect("raw UTF-8 JSON stream must parse cleanly");
        assert_eq!(parsed["sessionId"], "paginate-session");
        assert_eq!(parsed["epoch"], "e1");
        assert_eq!(parsed["hasMore"], page.has_more);

        let items = parsed["items"].as_array().unwrap();
        assert_eq!(items.len(), page.item_count);
        for item in items {
            collected_ordinals.push(item["ordinal"].as_i64().unwrap());
            collected_payloads.push(item["payload"].clone());
        }
        pages += 1;
        if !page.has_more {
            assert!(page.next_cursor.is_none());
            assert!(parsed["nextCursor"].is_null());
            break;
        }
        cursor = page.next_cursor;
        assert_eq!(parsed["nextCursor"].as_i64(), cursor);
    }

    assert_eq!(pages, 9); // ceil(137 / 17) = 9
    assert_eq!(collected_ordinals.len(), total_items);
    let expected_ordinals: Vec<i64> = (0..total_items).map(|i| i as i64 * 10).collect();
    assert_eq!(collected_ordinals, expected_ordinals);
    assert_eq!(collected_payloads, expected_payloads);

    store.close();
}
