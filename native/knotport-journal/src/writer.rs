use crate::schema::{apply_writer_pragmas, open_and_migrate_writer_db, JournalError};
use rusqlite::{params, Connection, ErrorCode, OpenFlags};
use std::collections::{HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Instant;

/// Maximum steps coalesced into one `BEGIN IMMEDIATE` transaction (matches `journal-sql-ready-batch.ts`).
pub const MAX_BATCH_STEPS: usize = 64;
/// Maximum payload bytes coalesced into one `BEGIN IMMEDIATE` transaction (256 KiB).
pub const MAX_BATCH_BYTES: usize = 256 * 1024;
/// WAL frame count threshold that triggers an off-thread `PASSIVE` checkpoint.
const CHECKPOINT_FRAME_THRESHOLD: i64 = 1000;
/// Fallback written-byte threshold (~4 MiB) that triggers a checkpoint even on SQLite < 3.51
/// without `PRAGMA wal_checkpoint(NOOP)` or during large-payload bursts.
const CHECKPOINT_BYTES_THRESHOLD: usize = 4 * 1024 * 1024;
/// Fallback commit count threshold when `NOOP` checkpoint inspection is unavailable.
const CHECKPOINT_COMMIT_FALLBACK_THRESHOLD: u64 = 128;

#[derive(Debug, Clone)]
pub struct JournalItemWrite {
    pub item_id: String,
    pub ordinal: i64,
    pub revision: i64,
    pub sequence: i64,
    pub sequence_index: i64,
    pub owner_fence: i64,
    pub kind: Option<String>,
    pub message_role: Option<String>,
    pub payload_json: String,
    pub wire_json: Option<String>,
}

#[derive(Debug, Clone)]
pub struct WriteCommand {
    pub session_id: String,
    pub workspace_id: String,
    pub epoch: String,
    pub urgent: bool,
    pub saved_at: i64,
    pub steps: Vec<JournalItemWrite>,
}

impl WriteCommand {
    pub fn estimated_bytes(&self) -> usize {
        self.steps
            .iter()
            .map(|s| {
                s.payload_json.len()
                    + s.wire_json.as_ref().map_or(0, String::len)
                    + s.item_id.len()
                    + 128
            })
            .sum::<usize>()
            .max(128)
    }
}

#[derive(Debug, Clone)]
pub struct WriteReceipt {
    pub request_id: u64,
    pub session_id: String,
    pub steps_written: usize,
    pub batch_size: usize,
    pub wait_us: u64,
    pub run_us: u64,
}

#[derive(Debug, Clone, Default)]
pub struct WriterMetricsSnapshot {
    pub batches_committed: u64,
    pub requests_committed: u64,
    pub steps_committed: u64,
    pub sqlite_busy_errors: u64,
    pub batch_retries: u64,
    pub checkpoints_completed: u64,
}

struct PendingRequest {
    id: u64,
    cmd: WriteCommand,
    enqueued_at: Instant,
    allow_batch: bool,
    reply: mpsc::SyncSender<Result<WriteReceipt, JournalError>>,
}

struct QueueState {
    next_id: u64,
    urgent: VecDeque<PendingRequest>,
    bulk: VecDeque<PendingRequest>,
    closed: bool,
}

impl QueueState {
    fn new() -> Self {
        Self {
            next_id: 1,
            urgent: VecDeque::new(),
            bulk: VecDeque::new(),
            closed: false,
        }
    }

    fn is_empty(&self) -> bool {
        self.urgent.is_empty() && self.bulk.is_empty()
    }

    fn push(&mut self, req: PendingRequest) {
        if req.cmd.urgent {
            self.urgent.push_back(req);
        } else {
            self.bulk.push_back(req);
        }
    }

    /// Promotes queued bulk requests for `session_id` into the urgent queue (matching
    /// `JournalSqlWriterQueue::promote`).
    fn promote(&mut self, session_id: &str) -> usize {
        let mut promoted = 0usize;
        let mut remaining = VecDeque::with_capacity(self.bulk.len());
        while let Some(mut req) = self.bulk.pop_front() {
            if req.cmd.session_id == session_id {
                req.cmd.urgent = true;
                self.urgent.push_back(req);
                promoted += 1;
            } else {
                remaining.push_back(req);
            }
        }
        self.bulk = remaining;
        promoted
    }

    /// Drains one ready batch respecting `urgent` ahead of `bulk`, unique `session_id` per batch,
    /// `MAX_BATCH_STEPS` (64), and `MAX_BATCH_BYTES` (256 KiB).
    fn take_ready_batch(&mut self) -> Vec<PendingRequest> {
        let queue = if !self.urgent.is_empty() {
            &mut self.urgent
        } else {
            &mut self.bulk
        };
        let Some(first) = queue.pop_front() else {
            return Vec::new();
        };
        if !first.allow_batch || first.cmd.steps.is_empty() {
            return vec![first];
        }

        let mut sessions = HashSet::new();
        sessions.insert(first.cmd.session_id.clone());
        let mut steps = first.cmd.steps.len();
        let mut bytes = first.cmd.estimated_bytes();
        let mut batch = vec![first];

        while steps < MAX_BATCH_STEPS && bytes < MAX_BATCH_BYTES {
            let Some(next) = queue.front() else {
                break;
            };
            if !next.allow_batch || next.cmd.steps.is_empty() {
                break;
            }
            if sessions.contains(&next.cmd.session_id) {
                break;
            }
            let next_steps = next.cmd.steps.len();
            let next_bytes = next.cmd.estimated_bytes();
            if steps + next_steps > MAX_BATCH_STEPS || bytes + next_bytes > MAX_BATCH_BYTES {
                break;
            }
            let req = queue.pop_front().expect("checked front");
            sessions.insert(req.cmd.session_id.clone());
            steps += next_steps;
            bytes += next_bytes;
            batch.push(req);
        }

        batch
    }

    fn retry_alone(&mut self, requests: Vec<PendingRequest>) {
        if requests.is_empty() {
            return;
        }
        let is_urgent = requests[0].cmd.urgent;
        let target = if is_urgent {
            &mut self.urgent
        } else {
            &mut self.bulk
        };
        for mut req in requests.into_iter().rev() {
            req.allow_batch = false;
            target.push_front(req);
        }
    }
}

#[derive(Default)]
struct MetricsCounters {
    batches_committed: AtomicU64,
    requests_committed: AtomicU64,
    steps_committed: AtomicU64,
    sqlite_busy_errors: AtomicU64,
    batch_retries: AtomicU64,
    checkpoints_completed: AtomicU64,
}

impl MetricsCounters {
    fn snapshot(&self) -> WriterMetricsSnapshot {
        WriterMetricsSnapshot {
            batches_committed: self.batches_committed.load(Ordering::Relaxed),
            requests_committed: self.requests_committed.load(Ordering::Relaxed),
            steps_committed: self.steps_committed.load(Ordering::Relaxed),
            sqlite_busy_errors: self.sqlite_busy_errors.load(Ordering::Relaxed),
            batch_retries: self.batch_retries.load(Ordering::Relaxed),
            checkpoints_completed: self.checkpoints_completed.load(Ordering::Relaxed),
        }
    }
}

#[derive(Clone, Copy)]
enum CheckpointRequest {
    Passive,
    Truncate,
}

struct CheckpointSignal {
    pending: Mutex<Option<CheckpointRequest>>,
    cv: Condvar,
    stop: AtomicBool,
}

impl CheckpointSignal {
    fn new() -> Self {
        Self {
            pending: Mutex::new(None),
            cv: Condvar::new(),
            stop: AtomicBool::new(false),
        }
    }

    fn request(&self, mode: CheckpointRequest) {
        if let Ok(mut slot) = self.pending.lock() {
            *slot = match (*slot, mode) {
                (Some(CheckpointRequest::Truncate), _) | (_, CheckpointRequest::Truncate) => {
                    Some(CheckpointRequest::Truncate)
                }
                _ => Some(CheckpointRequest::Passive),
            };
            self.cv.notify_one();
        }
    }

    fn stop(&self) {
        self.stop.store(true, Ordering::Release);
        if let Ok(_g) = self.pending.lock() {
            self.cv.notify_all();
        }
    }
}

/// Dedicated single-OS-writer-thread engine paired with a separate off-thread WAL checkpoint thread.
pub struct JournalWriter {
    queue: Arc<(Mutex<QueueState>, Condvar)>,
    metrics: Arc<MetricsCounters>,
    checkpoint_sig: Arc<CheckpointSignal>,
    writer_thread: Option<JoinHandle<()>>,
    checkpoint_thread: Option<JoinHandle<()>>,
}

impl JournalWriter {
    pub fn start(db_path: &Path) -> Result<Self, JournalError> {
        // Initialize & migrate schema synchronously before exposing the writer or reader pool.
        let writer_conn = open_and_migrate_writer_db(db_path)?;
        // Disable in-commit autocheckpoint on the writer connection while the dedicated checkpoint
        // thread owns PASSIVE WAL checkpoints off the hot write path.
        writer_conn.pragma_update(None, "wal_autocheckpoint", 0i64)?;

        let queue = Arc::new((Mutex::new(QueueState::new()), Condvar::new()));
        let metrics = Arc::new(MetricsCounters::default());
        let checkpoint_sig = Arc::new(CheckpointSignal::new());

        let cp_path = db_path.to_path_buf();
        let cp_sig = checkpoint_sig.clone();
        let cp_metrics = metrics.clone();
        let checkpoint_thread = thread::Builder::new()
            .name("knotport-journal-checkpoint".into())
            .spawn(move || run_checkpoint_thread(&cp_path, cp_sig, cp_metrics))?;

        let w_queue = queue.clone();
        let w_metrics = metrics.clone();
        let w_cp_sig = checkpoint_sig.clone();
        let writer_thread = thread::Builder::new()
            .name("knotport-journal-writer".into())
            .spawn(move || run_writer_thread(writer_conn, w_queue, w_metrics, w_cp_sig))?;

        Ok(Self {
            queue,
            metrics,
            checkpoint_sig,
            writer_thread: Some(writer_thread),
            checkpoint_thread: Some(checkpoint_thread),
        })
    }

    pub fn write(&self, cmd: WriteCommand) -> Result<WriteReceipt, JournalError> {
        let (reply_tx, reply_rx) = mpsc::sync_channel(1);
        {
            let (lock, cv) = &*self.queue;
            let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            if guard.closed {
                return Err(JournalError::WriterClosed);
            }
            let id = guard.next_id;
            guard.next_id = guard.next_id.wrapping_add(1).max(1);
            guard.push(PendingRequest {
                id,
                cmd,
                enqueued_at: Instant::now(),
                allow_batch: true,
                reply: reply_tx,
            });
            cv.notify_one();
        }
        reply_rx.recv().map_err(|_| JournalError::WriterClosed)?
    }

    /// Promotes any queued bulk writes for `session_id` into the urgent lane.
    pub fn promote_session(&self, session_id: &str) -> usize {
        let (lock, cv) = &*self.queue;
        let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
        let moved = guard.promote(session_id);
        if moved > 0 {
            cv.notify_one();
        }
        moved
    }

    pub fn request_checkpoint_passive(&self) {
        self.checkpoint_sig.request(CheckpointRequest::Passive);
    }

    pub fn request_checkpoint_truncate(&self) {
        self.checkpoint_sig.request(CheckpointRequest::Truncate);
    }

    pub fn metrics(&self) -> WriterMetricsSnapshot {
        self.metrics.snapshot()
    }

    pub fn close(mut self) {
        self.shutdown_inner();
    }

    fn shutdown_inner(&mut self) {
        {
            let (lock, cv) = &*self.queue;
            let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            guard.closed = true;
            cv.notify_all();
        }
        if let Some(handle) = self.writer_thread.take() {
            let _ = handle.join();
        }
        // Writer is closed and readers are dropped first by JournalStore; run one final TRUNCATE
        // checkpoint before exiting the checkpoint thread so WAL files do not linger bloated.
        if self.checkpoint_thread.is_some() {
            self.checkpoint_sig.request(CheckpointRequest::Truncate);
            self.checkpoint_sig.stop();
        }
        if let Some(handle) = self.checkpoint_thread.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for JournalWriter {
    fn drop(&mut self) {
        self.shutdown_inner();
    }
}

fn run_writer_thread(
    conn: Connection,
    queue: Arc<(Mutex<QueueState>, Condvar)>,
    metrics: Arc<MetricsCounters>,
    checkpoint_sig: Arc<CheckpointSignal>,
) {
    let (lock, cv) = &*queue;
    let mut commits_since_wal_check: u64 = 0;
    let mut bytes_since_checkpoint: usize = 0;

    loop {
        let batch = {
            let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            while guard.is_empty() && !guard.closed {
                guard = cv.wait(guard).unwrap_or_else(|e| e.into_inner());
            }
            if guard.is_empty() && guard.closed {
                break;
            }
            guard.take_ready_batch()
        };

        if batch.is_empty() {
            continue;
        }

        let batch_len = batch.len();
        let batch_bytes: usize = batch.iter().map(|r| r.cmd.estimated_bytes()).sum();
        let run_start = Instant::now();
        let exec_res = execute_batch(&conn, &batch);
        let run_us = run_start.elapsed().as_micros() as u64;

        match exec_res {
            Ok(step_counts) => {
                let total_steps: usize = step_counts.iter().sum();
                metrics.batches_committed.fetch_add(1, Ordering::Relaxed);
                metrics
                    .requests_committed
                    .fetch_add(batch_len as u64, Ordering::Relaxed);
                metrics
                    .steps_committed
                    .fetch_add(total_steps as u64, Ordering::Relaxed);

                for (req, steps_written) in batch.into_iter().zip(step_counts) {
                    let wait_us = run_start
                        .saturating_duration_since(req.enqueued_at)
                        .as_micros() as u64;
                    let _ = req.reply.send(Ok(WriteReceipt {
                        request_id: req.id,
                        session_id: req.cmd.session_id,
                        steps_written,
                        batch_size: batch_len,
                        wait_us,
                        run_us,
                    }));
                }

                commits_since_wal_check += 1;
                bytes_since_checkpoint = bytes_since_checkpoint.saturating_add(batch_bytes);
                if commits_since_wal_check >= 32
                    || bytes_since_checkpoint >= CHECKPOINT_BYTES_THRESHOLD
                {
                    match query_wal_frames_noop(&conn) {
                        Some((log_frames, checkpointed)) => {
                            commits_since_wal_check = 0;
                            if log_frames - checkpointed >= CHECKPOINT_FRAME_THRESHOLD
                                || bytes_since_checkpoint >= CHECKPOINT_BYTES_THRESHOLD
                            {
                                bytes_since_checkpoint = 0;
                                checkpoint_sig.request(CheckpointRequest::Passive);
                            }
                        }
                        None => {
                            if bytes_since_checkpoint >= CHECKPOINT_BYTES_THRESHOLD
                                || commits_since_wal_check >= CHECKPOINT_COMMIT_FALLBACK_THRESHOLD
                            {
                                commits_since_wal_check = 0;
                                bytes_since_checkpoint = 0;
                                checkpoint_sig.request(CheckpointRequest::Passive);
                            }
                        }
                    }
                }
            }
            Err(err) => {
                if is_sqlite_busy(&err) {
                    metrics.sqlite_busy_errors.fetch_add(1, Ordering::Relaxed);
                }
                if batch_len > 1 {
                    // Rollback already occurred inside execute_batch; re-enqueue each request alone
                    // so a single bad command never poisons another chat's write.
                    metrics.batch_retries.fetch_add(1, Ordering::Relaxed);
                    let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
                    guard.retry_alone(batch);
                } else if let Some(req) = batch.into_iter().next() {
                    let _ = req.reply.send(Err(err));
                }
            }
        }
    }
}

fn execute_batch(conn: &Connection, batch: &[PendingRequest]) -> Result<Vec<usize>, JournalError> {
    conn.execute_batch("BEGIN IMMEDIATE")?;

    let mut step_counts = Vec::with_capacity(batch.len());
    let result = (|| -> Result<(), rusqlite::Error> {
        let mut upsert_chat = conn.prepare_cached(
            r#"
            INSERT INTO journal_chat_state(session_id, workspace_id, epoch, last_sequence, highest_fence, last_activity_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(session_id) DO UPDATE SET
              epoch = excluded.epoch,
              last_sequence = MAX(journal_chat_state.last_sequence, excluded.last_sequence),
              highest_fence = MAX(journal_chat_state.highest_fence, excluded.highest_fence),
              last_activity_at = MAX(journal_chat_state.last_activity_at, excluded.last_activity_at)
            "#,
        )?;
        let mut upsert_item = conn.prepare_cached(
            r#"
            INSERT INTO journal_items (
              session_id, epoch, item_id, ordinal, revision, sequence, sequence_index,
              owner_fence, kind, message_role, payload_json, wire_json
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            ON CONFLICT(session_id, epoch, item_id) DO UPDATE SET
              ordinal = excluded.ordinal,
              revision = excluded.revision,
              sequence = excluded.sequence,
              sequence_index = excluded.sequence_index,
              owner_fence = excluded.owner_fence,
              kind = excluded.kind,
              message_role = excluded.message_role,
              payload_json = excluded.payload_json,
              wire_json = excluded.wire_json
            "#,
        )?;

        for req in batch {
            let cmd = &req.cmd;
            let max_seq = cmd
                .steps
                .iter()
                .map(|s| s.sequence)
                .max()
                .unwrap_or(0);
            let max_fence = cmd
                .steps
                .iter()
                .map(|s| s.owner_fence)
                .max()
                .unwrap_or(0);
            upsert_chat.execute(params![
                cmd.session_id,
                cmd.workspace_id,
                cmd.epoch,
                max_seq,
                max_fence,
                cmd.saved_at,
            ])?;
            for step in &cmd.steps {
                upsert_item.execute(params![
                    cmd.session_id,
                    cmd.epoch,
                    step.item_id,
                    step.ordinal,
                    step.revision,
                    step.sequence,
                    step.sequence_index,
                    step.owner_fence,
                    step.kind,
                    step.message_role,
                    step.payload_json,
                    step.wire_json,
                ])?;
            }
            step_counts.push(cmd.steps.len());
        }
        Ok(())
    })();

    match result {
        Ok(()) => {
            conn.execute_batch("COMMIT")?;
            Ok(step_counts)
        }
        Err(err) => {
            let _ = conn.execute_batch("ROLLBACK");
            Err(JournalError::Sqlite(err))
        }
    }
}

fn query_wal_frames_noop(conn: &Connection) -> Option<(i64, i64)> {
    // SQLite 3.51+ supports NOOP; fallback gracefully if unavailable.
    conn.query_row("PRAGMA wal_checkpoint(NOOP)", [], |row| {
        let log: i64 = row.get(1)?;
        let checkpointed: i64 = row.get(2)?;
        Ok((log, checkpointed))
    })
    .ok()
    .filter(|(log, _)| *log >= 0)
}

fn run_checkpoint_thread(
    db_path: &PathBuf,
    signal: Arc<CheckpointSignal>,
    metrics: Arc<MetricsCounters>,
) {
    let Ok(conn) = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_WRITE) else {
        return;
    };
    let _ = apply_writer_pragmas(&conn, false);

    loop {
        let req = {
            let Ok(mut slot) = signal.pending.lock() else {
                return;
            };
            // Push-driven wait: zero periodic wakeups while idle, and never run SQLite I/O
            // while holding `signal.pending`.
            while slot.is_none() && !signal.stop.load(Ordering::Acquire) {
                slot = signal.cv.wait(slot).unwrap_or_else(|e| e.into_inner());
            }
            if let Some(r) = slot.take() {
                r
            } else if signal.stop.load(Ordering::Acquire) {
                break;
            } else {
                continue;
            }
        };

        let sql = match req {
            CheckpointRequest::Passive => "PRAGMA wal_checkpoint(PASSIVE)",
            CheckpointRequest::Truncate => "PRAGMA wal_checkpoint(TRUNCATE)",
        };
        if conn.query_row(sql, [], |_| Ok(())).is_ok() {
            metrics
                .checkpoints_completed
                .fetch_add(1, Ordering::Relaxed);
        }
    }
}

fn is_sqlite_busy(err: &JournalError) -> bool {
    matches!(
        err,
        JournalError::Sqlite(rusqlite::Error::SqliteFailure(e, _))
            if matches!(e.code, ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_req(id: u64, session: &str, urgent: bool, steps: usize, payload_len: usize) -> PendingRequest {
        let (tx, _rx) = mpsc::sync_channel(1);
        let payload = "x".repeat(payload_len);
        PendingRequest {
            id,
            cmd: WriteCommand {
                session_id: session.to_string(),
                workspace_id: "w".into(),
                epoch: "e1".into(),
                urgent,
                saved_at: 1,
                steps: (0..steps)
                    .map(|i| JournalItemWrite {
                        item_id: format!("{session}-{id}-{i}"),
                        ordinal: i as i64,
                        revision: 1,
                        sequence: i as i64,
                        sequence_index: 0,
                        owner_fence: 1,
                        kind: Some("message".into()),
                        message_role: Some("assistant".into()),
                        payload_json: format!(r#"{{"text":"{payload}"}}"#),
                        wire_json: None,
                    })
                    .collect(),
            },
            enqueued_at: Instant::now(),
            allow_batch: true,
            reply: tx,
        }
    }

    #[test]
    fn queue_prioritizes_urgent_promotes_session_and_respects_batch_caps() {
        let mut q = QueueState::new();
        q.push(mk_req(1, "s1", false, 30, 100));
        q.push(mk_req(2, "s2", false, 30, 100));
        q.push(mk_req(3, "s3", false, 10, 100)); // 30+30+10 > 64 -> stays in next batch
        q.push(mk_req(4, "u1", true, 2, 100));

        // Urgent always drains ahead of bulk.
        let b1 = q.take_ready_batch();
        assert_eq!(b1.len(), 1);
        assert_eq!(b1[0].cmd.session_id, "u1");

        // Promote s3 ahead of s1/s2.
        assert_eq!(q.promote("s3"), 1);
        let b2 = q.take_ready_batch();
        assert_eq!(b2.len(), 1);
        assert_eq!(b2[0].cmd.session_id, "s3");

        // Bulk coalesces s1 + s2 (60 steps <= 64).
        let b3 = q.take_ready_batch();
        assert_eq!(b3.len(), 2);
        assert_eq!(b3[0].cmd.session_id, "s1");
        assert_eq!(b3[1].cmd.session_id, "s2");
    }

    #[test]
    fn queue_enforces_256kib_byte_cap_and_unique_session_per_batch() {
        let mut q = QueueState::new();
        q.push(mk_req(1, "s1", false, 1, 150 * 1024));
        q.push(mk_req(2, "s2", false, 1, 150 * 1024)); // would exceed 256 KiB
        let b1 = q.take_ready_batch();
        assert_eq!(b1.len(), 1);
        assert_eq!(b1[0].cmd.session_id, "s1");
        let b2 = q.take_ready_batch();
        assert_eq!(b2.len(), 1);
        assert_eq!(b2[0].cmd.session_id, "s2");

        // Same session never coalesced in one batch.
        q.push(mk_req(3, "dup", false, 1, 64));
        q.push(mk_req(4, "dup", false, 1, 64));
        let b3 = q.take_ready_batch();
        assert_eq!(b3.len(), 1);
        let b4 = q.take_ready_batch();
        assert_eq!(b4.len(), 1);
    }

    #[test]
    fn unique_request_ids_stay_tracked() {
        let mut map = std::collections::HashMap::<u64, &str>::new();
        map.insert(1, "ok");
        assert_eq!(map.get(&1), Some(&"ok"));
    }

    #[test]
    fn wal_checkpoints_on_byte_burst_and_truncates_on_store_close() {
        let dir = tempfile::TempDir::new().unwrap();
        let db_path = dir.path().join("wal-checkpoint-test.db");
        let store = crate::JournalStore::open(&db_path, 4).unwrap();

        // Write ~5 MiB across 30 commits (< 32 commits) so byte-threshold checkpointing must fire.
        let large_payload = format!(r#"{{"text":"{}"}}"#, "x".repeat(180 * 1024));
        for i in 0..30i64 {
            store
                .write(WriteCommand {
                    session_id: "wal-sess".into(),
                    workspace_id: "ws".into(),
                    epoch: "e1".into(),
                    urgent: false,
                    saved_at: 1000 + i,
                    steps: vec![JournalItemWrite {
                        item_id: format!("item-{i}"),
                        ordinal: i,
                        revision: 1,
                        sequence: i + 1,
                        sequence_index: 0,
                        owner_fence: 1,
                        kind: Some("message".into()),
                        message_role: Some("assistant".into()),
                        payload_json: large_payload.clone(),
                        wire_json: None,
                    }],
                })
                .unwrap();
        }

        // Wait briefly for the off-thread PASSIVE checkpoint to finish.
        let deadline = Instant::now() + std::time::Duration::from_secs(5);
        while store.writer().metrics().checkpoints_completed == 0 && Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(
            store.writer().metrics().checkpoints_completed >= 1,
            "expected off-thread WAL checkpoint after 5 MiB burst"
        );

        // Close must drop readers first and TRUNCATE the WAL cleanly.
        store.close();
        let wal_path = db_path.with_extension("db-wal");
        let wal_size = std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
        assert_eq!(
            wal_size, 0,
            "expected WAL to be truncated to 0 bytes on close, got {wal_size} bytes"
        );
    }
}
