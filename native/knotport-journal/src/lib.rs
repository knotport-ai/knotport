pub mod reader;
pub mod schema;
pub mod writer;

pub use reader::{JournalReadPool, JsonPageBytes, PageQuery};
pub use schema::{
    open_and_migrate_writer_db, JournalError, JOURNAL_BUSY_TIMEOUT_MS,
    JOURNAL_DOMAIN_SCHEMA_VERSION, JOURNAL_MMAP_SIZE_BYTES, JOURNAL_READER_CACHE_SIZE_KIB,
    JOURNAL_SIZE_LIMIT_BYTES, JOURNAL_WRITER_CACHE_SIZE_KIB,
};
pub use writer::{
    JournalItemWrite, JournalWriter, WriteCommand, WriteReceipt, WriterMetricsSnapshot,
    MAX_BATCH_BYTES, MAX_BATCH_STEPS,
};

use std::path::{Path, PathBuf};

/// Unified `agent-session-domain.db` handle combining:
/// - 1 dedicated OS writer thread (`BEGIN IMMEDIATE`, `urgent`/`bulk` priority queues, 64 steps / 256 KiB batching)
/// - 1 separate off-thread WAL checkpoint thread
/// - `r2d2` concurrent WAL read pool returning raw UTF-8 JSON bytes
pub struct JournalStore {
    db_path: PathBuf,
    // Declare readers before writer so implicit Drop closes pooled readers before the writer's
    // final TRUNCATE checkpoint runs.
    readers: JournalReadPool,
    writer: JournalWriter,
}

impl JournalStore {
    pub fn open(db_path: impl AsRef<Path>, reader_pool_size: u32) -> Result<Self, JournalError> {
        let path = db_path.as_ref().to_path_buf();
        let writer = JournalWriter::start(&path)?;
        let readers = JournalReadPool::open(&path, reader_pool_size)?;
        Ok(Self {
            db_path: path,
            readers,
            writer,
        })
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    pub fn writer(&self) -> &JournalWriter {
        &self.writer
    }

    pub fn readers(&self) -> &JournalReadPool {
        &self.readers
    }

    pub fn write(&self, cmd: WriteCommand) -> Result<WriteReceipt, JournalError> {
        self.writer.write(cmd)
    }

    pub fn promote_session(&self, session_id: &str) -> usize {
        self.writer.promote_session(session_id)
    }

    pub fn read_items_page_json_bytes(&self, query: &PageQuery) -> Result<JsonPageBytes, JournalError> {
        self.readers.read_items_page_json_bytes(query)
    }

    pub fn close(self) {
        let Self {
            readers, writer, ..
        } = self;
        drop(readers);
        writer.close();
    }
}
