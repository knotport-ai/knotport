use rusqlite::{Connection, OpenFlags};
use std::path::Path;
use thiserror::Error;

pub const JOURNAL_DOMAIN_SCHEMA_VERSION: i64 = 2;
pub const JOURNAL_BUSY_TIMEOUT_MS: i64 = 5000;
pub const JOURNAL_MMAP_SIZE_BYTES: i64 = 1_073_741_824; // 1 GiB
/// Same budget as the Node journal writer (`journal-sql-worker-writes.ts`).
pub const JOURNAL_WRITER_CACHE_SIZE_KIB: i64 = -16_384; // 16 MiB
/// Per pooled reader: hot pages already live in the shared mmap, so a private cache stays small.
pub const JOURNAL_READER_CACHE_SIZE_KIB: i64 = -8_192; // 8 MiB
pub const JOURNAL_SIZE_LIMIT_BYTES: i64 = 128 * 1024 * 1024; // 128 MiB

#[derive(Debug, Error)]
pub enum JournalError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("sqlite value conversion error: {0}")]
    FromSql(#[from] rusqlite::types::FromSqlError),
    #[error("connection pool error: {0}")]
    Pool(#[from] r2d2::Error),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("journal writer thread stopped")]
    WriterClosed,
    #[error("journal database is read-only (schema version {stored} > {supported})")]
    NewerSchemaReadOnly { stored: i64, supported: i64 },
    #[error("journal error: {0}")]
    Other(String),
}

pub const JOURNAL_DOMAIN_SCHEMA_001: &str = r#"
CREATE TABLE agent_session_records (
  session_id TEXT PRIMARY KEY,
  record_json TEXT NOT NULL,
  adopted_native_id TEXT GENERATED ALWAYS AS (
    CASE WHEN json_valid(record_json) THEN COALESCE(
      json_extract(record_json,'$.providerHandleChain[#-1].handle.nativeId'),
      json_extract(record_json,'$.providerHandleChain[#-1].handle.sessionId'),
      json_extract(record_json,'$.providerHandleChain[#-1].handle.threadId')) END
  ) VIRTUAL
);
CREATE INDEX agent_session_records_adopted_native ON agent_session_records(adopted_native_id);
CREATE TABLE agent_session_operations (
  operation_key TEXT PRIMARY KEY,
  row_json TEXT NOT NULL,
  operation_id TEXT GENERATED ALWAYS AS (
    CASE WHEN json_valid(row_json) THEN json_extract(row_json, '$.operationId') END
  ) VIRTUAL,
  expires_at INTEGER GENERATED ALWAYS AS (
    CASE WHEN json_valid(row_json) THEN json_extract(row_json, '$.expiresAt') END
  ) VIRTUAL
);
CREATE INDEX agent_session_operations_identity ON agent_session_operations(operation_id);
CREATE INDEX agent_session_operations_expiry ON agent_session_operations(expires_at,operation_key);
CREATE TABLE agent_session_retired_claim_keys (
  key_id TEXT PRIMARY KEY,
  retired_at INTEGER NOT NULL
);
CREATE TABLE agent_session_tabs (
  tab_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE TABLE agent_session_store_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE agent_session_command_receipts (
  operation_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES agent_session_records(session_id) ON DELETE CASCADE,
  caller_key TEXT NOT NULL,
  method TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL,
  result_json TEXT,
  rejection_json TEXT,
  accepted_at INTEGER NOT NULL,
  PRIMARY KEY(operation_id, caller_key)
);
CREATE TABLE agent_session_attachment_claims (
  upload_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY(upload_id, session_id)
);
CREATE TABLE agent_session_attachment_sweeps (
  upload_id TEXT NOT NULL PRIMARY KEY,
  started_at INTEGER NOT NULL
);

CREATE TABLE journal_chat_state (
  session_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  epoch TEXT,
  last_sequence INTEGER NOT NULL DEFAULT 0,
  retained_sequence INTEGER NOT NULL DEFAULT 0,
  highest_fence INTEGER NOT NULL DEFAULT 0,
  context_boundary INTEGER NOT NULL DEFAULT 0,
  last_activity_at INTEGER NOT NULL DEFAULT 0,
  derived_turn_item_id TEXT,
  history_origin_json TEXT,
  accepted_handover_sequence INTEGER NOT NULL DEFAULT 0,
  queue_revision INTEGER NOT NULL DEFAULT 0,
  submissions_revision INTEGER NOT NULL DEFAULT 0,
  queue_latest_stop_json TEXT,
  queue_manual_stop_json TEXT,
  queue_resumed_sequence INTEGER NOT NULL DEFAULT 0,
  queue_reopened_sequence INTEGER NOT NULL DEFAULT 0,
  queue_clear_sequence INTEGER,
  queue_clear_operation_id TEXT,
  queue_clear_lifted INTEGER NOT NULL DEFAULT 0,
  queue_failure_boundary INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE journal_queue_clear_members (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  message_id TEXT NOT NULL,
  PRIMARY KEY(session_id, epoch, message_id)
) WITHOUT ROWID;
CREATE TABLE journal_items (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  item_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  sequence INTEGER NOT NULL,
  sequence_index INTEGER NOT NULL,
  owner_fence INTEGER NOT NULL,
  execution_owner INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0,
  root INTEGER NOT NULL DEFAULT 1,
  subagent_row INTEGER NOT NULL DEFAULT 0,
  subagent_group_key TEXT,
  turn_marker INTEGER NOT NULL DEFAULT 0,
  wire_version INTEGER,
  wire_bytes INTEGER,
  turn_item_id TEXT,
  queue_command_turn INTEGER NOT NULL DEFAULT 0,
  queue_failed_outcome INTEGER NOT NULL DEFAULT 0,
  queue_failed_at INTEGER NOT NULL DEFAULT 0,
  queue_failure_witnessed_through INTEGER NOT NULL DEFAULT 0,
  queue_failure_report_turn_item_id TEXT,
  kind TEXT,
  message_role TEXT,
  turn_id TEXT,
  provider_turn_id TEXT,
  codex_thread_id TEXT,
  codex_turn_id TEXT,
  legacy_provider_item_key TEXT,
  opener_item_id TEXT,
  context_clear INTEGER NOT NULL DEFAULT 0,
  goal_transition INTEGER NOT NULL DEFAULT 0,
  producer_agent_id TEXT,
  producer_parent_ref TEXT,
  producer_attempt INTEGER,
  prompt INTEGER NOT NULL DEFAULT 0,
  signed_out INTEGER NOT NULL DEFAULT 0,
  lifecycle_state TEXT,
  live_work INTEGER NOT NULL DEFAULT 0,
  context_window INTEGER NOT NULL DEFAULT 0,
  unverified_end INTEGER NOT NULL DEFAULT 0,
  turn_completed_at REAL,
  command_entry INTEGER NOT NULL DEFAULT 0,
  assistant_prose INTEGER NOT NULL DEFAULT 0,
  turn_scope_kind TEXT,
  payload_json TEXT NOT NULL,
  wire_json TEXT,
  detail_json TEXT,
  outline_source_json TEXT,
  original_stop_note_json TEXT,
  placement_json TEXT,
  PRIMARY KEY(session_id, epoch, item_id)
);
CREATE TABLE journal_settlements (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  settlement_id TEXT NOT NULL,
  PRIMARY KEY(session_id, epoch, settlement_id)
) WITHOUT ROWID;
CREATE TABLE journal_input_end_observations (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  source_item_key TEXT NOT NULL,
  observation_json TEXT NOT NULL,
  PRIMARY KEY(session_id,epoch,source_item_key)
) WITHOUT ROWID;
CREATE TABLE journal_item_subagent_names (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  subagent_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  sequence_index INTEGER NOT NULL,
  ordinal INTEGER NOT NULL,
  hidden INTEGER NOT NULL,
  PRIMARY KEY(session_id, epoch, subagent_id, item_id)
) WITHOUT ROWID;
CREATE TABLE journal_item_tombstones (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  item_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY(session_id, epoch, item_id)
) WITHOUT ROWID;
CREATE TABLE journal_removed_turns (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  PRIMARY KEY(session_id, epoch, turn_id)
) WITHOUT ROWID;
CREATE TABLE journal_item_aliases (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  provider_item_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  echo_declared INTEGER NOT NULL DEFAULT 0,
  echo_json TEXT,
  PRIMARY KEY(session_id, epoch, provider_item_id)
) WITHOUT ROWID;
CREATE TABLE journal_submission_attempts (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  message_id TEXT NOT NULL,
  attempt_sequence INTEGER NOT NULL,
  attempt_index INTEGER NOT NULL,
  current INTEGER NOT NULL CHECK(current IN (0,1)),
  item_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  submitted_at INTEGER NOT NULL,
  accepted_sequence INTEGER,
  submitted_sequence INTEGER,
  request_failure INTEGER NOT NULL DEFAULT 0,
  steer_turn_item_id TEXT,
  stopped_history INTEGER NOT NULL DEFAULT 0,
  covers_stopped_history INTEGER NOT NULL DEFAULT 0,
  fingerprint TEXT NOT NULL,
  dispatch_state TEXT NOT NULL,
  provider_item_id TEXT GENERATED ALWAYS AS (
    CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.providerItemId') END
  ) VIRTUAL,
  codex_thread_id TEXT,
  codex_turn_id TEXT,
  queued INTEGER NOT NULL DEFAULT 0,
  dispatch_fence INTEGER NOT NULL DEFAULT 0,
  signed_out INTEGER NOT NULL DEFAULT 0 CHECK(signed_out IN (0,1)),
  recovered INTEGER NOT NULL DEFAULT 0 CHECK(recovered IN (0,1)),
  candidate INTEGER NOT NULL DEFAULT 0,
  admitted_personal INTEGER NOT NULL DEFAULT 0 CHECK(admitted_personal IN (0,1)),
  echo_observed INTEGER NOT NULL DEFAULT 0 CHECK(echo_observed IN (0,1)),
  admission_body_json TEXT,
  admission_family_id TEXT,
  handover_fence INTEGER,
  facts_json TEXT NOT NULL DEFAULT '{}',
  outline_json TEXT,
  payload_json TEXT NOT NULL,
  PRIMARY KEY(session_id, epoch, message_id, attempt_sequence, attempt_index)
);
CREATE UNIQUE INDEX journal_submission_head ON journal_submission_attempts(session_id, epoch, message_id) WHERE current=1;
CREATE UNIQUE INDEX journal_submission_item ON journal_submission_attempts(session_id, epoch, item_id) WHERE current=1;
CREATE TABLE journal_send_receipts (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  message_id TEXT NOT NULL,
  cursor_sequence INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  PRIMARY KEY(session_id, epoch, message_id)
) WITHOUT ROWID;
CREATE TABLE journal_provider_activity (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  fence INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  PRIMARY KEY(session_id, epoch, fence)
) WITHOUT ROWID;
CREATE TABLE journal_events (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  saved_at INTEGER NOT NULL,
  changes_json TEXT NOT NULL,
  PRIMARY KEY(session_id, epoch, sequence)
);
CREATE TABLE journal_queue_cards (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  message_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  state TEXT NOT NULL,
  position REAL NOT NULL,
  command_turn_item_id TEXT,
  payload_json TEXT NOT NULL,
  PRIMARY KEY(session_id, epoch, message_id)
);
CREATE TABLE journal_edit_leases (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  caller_key TEXT NOT NULL,
  edit_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  card_revision INTEGER NOT NULL,
  expires_at REAL NOT NULL,
  PRIMARY KEY(session_id, epoch, owner_id, caller_key, edit_id)
) WITHOUT ROWID;
CREATE TABLE journal_maintenance (
  id INTEGER PRIMARY KEY CHECK(id=1),
  compacted_at INTEGER NOT NULL
);
CREATE TABLE journal_outline_cache (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  source_sequence INTEGER NOT NULL,
  source_revision INTEGER NOT NULL,
  budget_bytes INTEGER NOT NULL,
  outline_json TEXT NOT NULL,
  PRIMARY KEY(session_id,epoch)
) WITHOUT ROWID;
"#;

pub const JOURNAL_DOMAIN_SCHEMA_001_INDEXES: &str = r#"
CREATE INDEX journal_submission_sending ON journal_submission_attempts(session_id,epoch,ordinal,message_id)
  WHERE current=1 AND dispatch_state='pending';
CREATE INDEX idx_agent_session_clear_successor ON agent_session_records(
  CASE WHEN json_valid(record_json) THEN json_extract(record_json, '$.conversationCommand.replacementSessionId') END);
CREATE INDEX agent_session_command_receipts_session ON agent_session_command_receipts(session_id);
CREATE INDEX journal_chat_ready ON journal_chat_state(session_id) WHERE epoch IS NOT NULL;
CREATE INDEX journal_items_ordinal ON journal_items(session_id,epoch,ordinal);
CREATE INDEX journal_items_unsettled ON journal_items(session_id,epoch,ordinal,item_id)
  WHERE hidden=0 AND (lifecycle_state IN ('running','pending') OR live_work=1);
CREATE INDEX journal_items_context_window ON journal_items(session_id,epoch) WHERE hidden=0 AND context_window=1;
CREATE INDEX journal_items_unverified_end ON journal_items(session_id,epoch,ordinal,item_id) WHERE hidden=0 AND unverified_end=1;
CREATE INDEX journal_items_unverifiable_turn ON journal_items(session_id,epoch,ordinal,item_id) WHERE hidden=0 AND kind IN ('turn','status') AND lifecycle_state='unverifiable';
CREATE INDEX journal_items_interrupted_root ON journal_items(session_id,epoch,turn_completed_at,sequence,sequence_index,ordinal,item_id)
  WHERE hidden=0 AND root=1 AND kind IN ('turn','status') AND lifecycle_state='interrupted' AND turn_completed_at IS NOT NULL;
CREATE INDEX journal_item_subagent_names_item ON journal_item_subagent_names(session_id, epoch, item_id);
CREATE INDEX journal_item_subagent_names_visible ON journal_item_subagent_names(
  session_id, epoch, subagent_id, sequence, sequence_index, ordinal) WHERE hidden=0;
CREATE INDEX journal_item_aliases_target ON journal_item_aliases(session_id, epoch, item_id);
CREATE INDEX journal_submission_echo ON journal_submission_attempts(session_id, epoch, fingerprint, submitted_at, ordinal) WHERE current=1;
CREATE INDEX journal_submission_person_acceptance ON journal_submission_attempts(session_id, epoch, accepted_sequence DESC) WHERE dispatch_state='accepted' AND admitted_personal=1;
CREATE INDEX journal_submission_family ON journal_submission_attempts(session_id,epoch,admission_family_id,attempt_sequence,attempt_index,ordinal) WHERE current=1;
CREATE INDEX journal_submission_ordinal ON journal_submission_attempts(session_id,epoch,ordinal);
CREATE INDEX journal_submission_recovery ON journal_submission_attempts(session_id,epoch,ordinal,message_id)
  WHERE current=1 AND (dispatch_state='pending' OR (dispatch_state='unknown' AND recovered=0));
CREATE INDEX journal_submission_acceptance ON journal_submission_attempts(session_id, epoch, accepted_sequence DESC) WHERE dispatch_state='accepted';
CREATE INDEX journal_submission_candidates ON journal_submission_attempts(session_id,epoch,ordinal,message_id) WHERE current=1 AND candidate=1;
CREATE INDEX journal_submission_unsettled ON journal_submission_attempts(session_id,epoch,ordinal,message_id) WHERE current=1 AND dispatch_state IN ('pending','unknown');
CREATE INDEX journal_submission_status_accepted ON journal_submission_attempts(session_id,epoch,submitted_at,ordinal,message_id) WHERE current=1 AND dispatch_state='accepted';
CREATE INDEX journal_submission_status_failed ON journal_submission_attempts(session_id,epoch,accepted_sequence,ordinal,message_id) WHERE current=1 AND request_failure=1;
CREATE INDEX journal_submission_non_refused ON journal_submission_attempts(session_id,epoch,accepted_sequence,ordinal,message_id) WHERE current=1 AND dispatch_state<>'rejected' AND accepted_sequence IS NOT NULL;
CREATE INDEX journal_submission_steer ON journal_submission_attempts(session_id,epoch,steer_turn_item_id,accepted_sequence,ordinal) WHERE current=1 AND steer_turn_item_id IS NOT NULL;
CREATE INDEX journal_submission_submitted ON journal_submission_attempts(session_id,epoch,submitted_sequence) WHERE current=1 AND submitted_sequence IS NOT NULL;
CREATE INDEX journal_submission_stopped ON journal_submission_attempts(session_id,epoch,ordinal,message_id) WHERE current=1 AND stopped_history=1;
CREATE INDEX journal_submission_carriers ON journal_submission_attempts(session_id,epoch,ordinal,message_id) WHERE current=1 AND covers_stopped_history=1;
CREATE INDEX journal_send_receipt_sequence ON journal_send_receipts(session_id,epoch,cursor_sequence,message_id);
CREATE INDEX journal_queue_order ON journal_queue_cards(session_id, epoch, position, message_id)
  WHERE state IN ('waiting','returned');
CREATE INDEX journal_queue_last_position ON journal_queue_cards(session_id, epoch, position);
CREATE INDEX journal_queue_source_metadata ON journal_queue_cards(session_id,epoch,message_id,
  CASE WHEN json_valid(payload_json) THEN octet_length(json_extract(payload_json,'$.body')) END,
  CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.queuedAt.sequence') END);
CREATE INDEX journal_queue_returned_commands ON journal_queue_cards(session_id, epoch, command_turn_item_id)
  WHERE state='returned';
CREATE INDEX journal_edit_leases_message ON journal_edit_leases(session_id, epoch, message_id);
CREATE INDEX journal_edit_leases_deadline ON journal_edit_leases(session_id, epoch, expires_at);
CREATE INDEX journal_items_root_position ON journal_items(session_id, epoch, sequence, sequence_index, ordinal)
  WHERE hidden=0 AND root=1;
CREATE INDEX journal_items_queue_eligible_turn ON journal_items(session_id, epoch, sequence, sequence_index, ordinal)
  WHERE hidden=0 AND turn_marker=1 AND (queue_command_turn=0 OR queue_failed_outcome=0 OR queue_failed_at>0);
CREATE INDEX journal_items_turn_marker ON journal_items(session_id, epoch, sequence, sequence_index, ordinal)
  WHERE hidden=0 AND turn_marker=1;
CREATE INDEX journal_items_raw_turn_marker ON journal_items(session_id,epoch,sequence,ordinal)
  WHERE turn_marker=1;
CREATE INDEX journal_items_visible_position ON journal_items(session_id, epoch, sequence, sequence_index, ordinal)
  WHERE hidden=0;
CREATE INDEX journal_items_queue_failure_report ON journal_items(session_id, epoch, queue_failure_report_turn_item_id)
  WHERE hidden=0 AND queue_failure_report_turn_item_id IS NOT NULL;
CREATE INDEX journal_items_stop_turn ON journal_items(session_id, epoch, turn_item_id)
  WHERE hidden=0 AND turn_item_id IS NOT NULL;
CREATE INDEX journal_items_original_stop_note ON journal_items(session_id,epoch,ordinal)
  WHERE hidden=0 AND original_stop_note_json IS NOT NULL;
CREATE INDEX journal_items_teardown_turn ON journal_items(session_id,epoch,sequence,sequence_index,ordinal)
  WHERE hidden=0 AND root=1 AND turn_id IS NOT NULL AND queue_command_turn=0;
CREATE INDEX journal_events_saved_at ON journal_events(saved_at,session_id,epoch,sequence);
CREATE INDEX journal_items_kind ON journal_items(session_id, epoch, kind, ordinal) WHERE hidden=0;
CREATE INDEX journal_items_user_message ON journal_items(session_id, epoch, ordinal)
  WHERE hidden=0 AND kind='message' AND message_role='user';
CREATE INDEX journal_items_named_turn ON journal_items(session_id, epoch, turn_id, sequence, sequence_index, ordinal)
  WHERE hidden=0 AND turn_id IS NOT NULL;
CREATE INDEX journal_items_provider_turn ON journal_items(session_id,epoch,provider_turn_id,sequence,sequence_index,ordinal)
  WHERE provider_turn_id IS NOT NULL;
CREATE INDEX journal_items_codex_turn ON journal_items(session_id,epoch,codex_thread_id,codex_turn_id,sequence,sequence_index,ordinal)
  WHERE hidden=0 AND codex_turn_id IS NOT NULL;
CREATE INDEX journal_items_visible_provider_key ON journal_items(session_id,epoch,legacy_provider_item_key)
  WHERE hidden=0 AND legacy_provider_item_key IS NOT NULL;
CREATE INDEX journal_submission_codex_turn ON journal_submission_attempts(session_id,epoch,codex_thread_id,codex_turn_id,item_id)
  WHERE current=1 AND dispatch_state='accepted';
CREATE INDEX journal_items_opener ON journal_items(session_id, epoch, opener_item_id, ordinal)
  WHERE hidden=0 AND opener_item_id IS NOT NULL;
CREATE INDEX journal_items_context_clear ON journal_items(session_id, epoch, sequence)
  WHERE hidden=0 AND context_clear=1;
CREATE INDEX journal_items_raw_context_clear ON journal_items(session_id,epoch,sequence)
  WHERE context_clear=1;
CREATE INDEX journal_items_goal_transition ON journal_items(session_id, epoch, sequence, ordinal)
  WHERE hidden=0 AND goal_transition=1;
CREATE INDEX journal_items_producer_parent ON journal_items(session_id, epoch, producer_parent_ref, ordinal, producer_agent_id)
  WHERE hidden=0 AND producer_parent_ref IS NOT NULL;
CREATE INDEX journal_items_producer_attempt ON journal_items(session_id, epoch, producer_agent_id, producer_attempt)
  WHERE hidden=0 AND producer_agent_id IS NOT NULL;
CREATE INDEX journal_items_status_turn ON journal_items(session_id,epoch,sequence,sequence_index,ordinal) WHERE hidden=0 AND turn_id IS NOT NULL;
CREATE INDEX journal_items_status_prompt ON journal_items(session_id,epoch,sequence,sequence_index,ordinal) WHERE hidden=0 AND prompt=1;
CREATE INDEX journal_items_status_prose ON journal_items(session_id,epoch,sequence,sequence_index,ordinal) WHERE hidden=0 AND root=1 AND message_role='assistant' AND command_entry=0 AND assistant_prose=1;
CREATE INDEX journal_items_status_pending ON journal_items(session_id,epoch,sequence,sequence_index,ordinal) WHERE hidden=0 AND kind IN ('approval','question') AND lifecycle_state='pending';
CREATE INDEX journal_items_status_tool ON journal_items(session_id,epoch,sequence,sequence_index,ordinal) WHERE hidden=0 AND root=1 AND kind IN ('tool-call','diff');
CREATE INDEX journal_items_status_assistant ON journal_items(session_id,epoch) WHERE hidden=0 AND message_role='assistant';
CREATE INDEX journal_items_signed_out ON journal_items(session_id, epoch, COALESCE(execution_owner,owner_fence))
  WHERE hidden=0 AND root=1 AND signed_out=1;
CREATE INDEX journal_submission_accepted_position ON journal_submission_attempts(session_id, epoch, accepted_sequence, ordinal)
  WHERE current=1 AND accepted_sequence IS NOT NULL;
CREATE INDEX journal_submission_signed_out ON journal_submission_attempts(session_id,epoch,dispatch_fence)
  WHERE current=1 AND signed_out=1;
CREATE INDEX journal_submission_latest_fence ON journal_submission_attempts(session_id,epoch,dispatch_fence,submitted_at,ordinal) WHERE current=1;
CREATE INDEX journal_submission_order ON journal_submission_attempts(session_id, epoch, submitted_at, ordinal, message_id)
  WHERE current=1;
"#;

const JOURNAL_ADDITIVE_TABLES_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS journal_text_tail (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  item_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  text TEXT NOT NULL,
  saved_chars INTEGER NOT NULL,
  folded_chars INTEGER NOT NULL,
  saved_hash TEXT NOT NULL,
  skeleton TEXT NOT NULL,
  turn_item_id TEXT,
  PRIMARY KEY(session_id, epoch, item_id, seq)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS journal_text_tail_rewritten AFTER UPDATE OF payload_json ON journal_items
BEGIN
  DELETE FROM journal_text_tail
  WHERE session_id=OLD.session_id AND epoch=OLD.epoch AND item_id=OLD.item_id;
END;
CREATE TRIGGER IF NOT EXISTS journal_text_tail_removed AFTER DELETE ON journal_items
BEGIN
  DELETE FROM journal_text_tail
  WHERE session_id=OLD.session_id AND epoch=OLD.epoch AND item_id=OLD.item_id;
END;
CREATE INDEX IF NOT EXISTS journal_text_tail_turn
  ON journal_text_tail(session_id, epoch, turn_item_id, item_id) WHERE turn_item_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS journal_delivered_prompts (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  item_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  sequence_index INTEGER NOT NULL,
  ordinal INTEGER NOT NULL,
  owner_fence INTEGER NOT NULL,
  PRIMARY KEY(session_id, epoch, item_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS journal_delivered_prompt_position
  ON journal_delivered_prompts(session_id, epoch, sequence, sequence_index, ordinal);
CREATE TABLE IF NOT EXISTS journal_prompt_backfill (
  session_id TEXT PRIMARY KEY,
  done INTEGER NOT NULL,
  epoch TEXT,
  sequence INTEGER,
  sequence_index INTEGER,
  ordinal INTEGER,
  rowid INTEGER
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS journal_connector_replies (
  account TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  message_id TEXT NOT NULL,
  queued INTEGER NOT NULL,
  outcome TEXT,
  answer_delivery_id TEXT,
  turn_item_id TEXT,
  prose TEXT,
  failure_json TEXT,
  links_json TEXT,
  filled_at INTEGER,
  sent_at INTEGER,
  took_ms INTEGER,
  turn_started_at INTEGER,
  cut_turn_id TEXT,
  cut_kind TEXT,
  claim_message_id TEXT,
  quiet_rule TEXT,
  tools_ran INTEGER,
  empty_retried INTEGER,
  stop_covers_at INTEGER,
  PRIMARY KEY(account, delivery_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS journal_connector_replies_open
  ON journal_connector_replies(session_id, outcome, sent_at);
CREATE INDEX IF NOT EXISTS journal_connector_replies_message
  ON journal_connector_replies(session_id, epoch, message_id) WHERE outcome IS NULL;
CREATE INDEX IF NOT EXISTS journal_connector_replies_claim
  ON journal_connector_replies(claim_message_id) WHERE claim_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS journal_rewind_checkpoints (
  session_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  checkpoint_ref TEXT NOT NULL,
  cwd TEXT NOT NULL,
  wsl_distro TEXT,
  git_common_dir TEXT,
  status TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  PRIMARY KEY(session_id, item_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS journal_rewind_checkpoints_session_captured
  ON journal_rewind_checkpoints(session_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS journal_rewind_checkpoints_latest_ready
  ON journal_rewind_checkpoints(session_id, cwd, captured_at DESC)
  WHERE status = 'ready';
CREATE INDEX IF NOT EXISTS journal_rewind_checkpoints_deleting
  ON journal_rewind_checkpoints(captured_at ASC)
  WHERE status = 'deleting';

CREATE TABLE IF NOT EXISTS pr_chat_actions (
  chat_id         TEXT    NOT NULL,
  anchor_item_id  TEXT    NOT NULL,
  anchor_revision INTEGER NOT NULL,
  forge_host      TEXT    NOT NULL,
  owner           TEXT    NOT NULL,
  repo            TEXT    NOT NULL,
  number          INTEGER NOT NULL,
  kind            TEXT    NOT NULL,
  head_sha        TEXT,
  observed_at     INTEGER NOT NULL,
  PRIMARY KEY (chat_id, anchor_item_id, forge_host, owner, repo, number, kind)
);
CREATE INDEX IF NOT EXISTS pr_chat_actions_by_pr
  ON pr_chat_actions (forge_host, owner, repo, number);
CREATE TABLE IF NOT EXISTS pr_check_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  pr_key          TEXT    NOT NULL,
  head_sha        TEXT    NOT NULL,
  occurrence      INTEGER NOT NULL,
  verdict         TEXT    NOT NULL,
  completed_at    INTEGER NOT NULL,
  observed_at     INTEGER NOT NULL,
  is_current_head INTEGER NOT NULL,
  UNIQUE (pr_key, head_sha, occurrence)
);
CREATE TABLE IF NOT EXISTS pr_event_deliveries (
  chat_id  TEXT    NOT NULL,
  event_id INTEGER NOT NULL,
  state    TEXT    NOT NULL,
  item_id  TEXT,
  PRIMARY KEY (chat_id, event_id)
);
CREATE INDEX IF NOT EXISTS pr_event_deliveries_pending
  ON pr_event_deliveries (chat_id) WHERE state = 'pending';
CREATE TABLE IF NOT EXISTS pr_pending_heads (
  pr_key        TEXT    NOT NULL,
  head_sha      TEXT    NOT NULL,
  first_seen_at INTEGER NOT NULL,
  moved_at      INTEGER,
  expires_at    INTEGER,
  PRIMARY KEY (pr_key, head_sha)
);
CREATE TABLE IF NOT EXISTS pr_pending_actions (
  chat_id             TEXT    NOT NULL,
  anchor_item_id      TEXT    NOT NULL,
  anchor_revision     INTEGER NOT NULL,
  evidence_json       TEXT    NOT NULL,
  finished_at         INTEGER NOT NULL,
  resolve_deadline_at INTEGER NOT NULL,
  verify_deadline_at  INTEGER NOT NULL,
  next_attempt_at     INTEGER NOT NULL,
  attempts            INTEGER NOT NULL,
  PRIMARY KEY (chat_id, anchor_item_id)
);
CREATE INDEX IF NOT EXISTS pr_pending_actions_by_due ON pr_pending_actions (next_attempt_at);
CREATE TABLE IF NOT EXISTS pr_check_contexts (
  pr_key       TEXT    NOT NULL,
  head_sha     TEXT    NOT NULL,
  context      TEXT    NOT NULL,
  last_state   TEXT,
  last_run_id  TEXT,
  pending_seen INTEGER NOT NULL,
  PRIMARY KEY (pr_key, head_sha, context)
);

CREATE INDEX IF NOT EXISTS agent_session_tabs_session ON agent_session_tabs(session_id);
CREATE INDEX IF NOT EXISTS journal_submission_queued_card
  ON journal_submission_attempts(session_id, epoch, (CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.queuedMessageId') END)) WHERE current=1;
CREATE INDEX IF NOT EXISTS journal_submission_answered_turn
  ON journal_submission_attempts(session_id, epoch, (CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.answeredInTurn.turnItemId') END)) WHERE current=1;
CREATE INDEX IF NOT EXISTS journal_submission_provider_item
  ON journal_submission_attempts(session_id, epoch, provider_item_id) WHERE current=1;
CREATE INDEX IF NOT EXISTS journal_items_send_place
  ON journal_items(session_id, epoch, sequence, item_id) WHERE hidden=0 AND (kind IS NULL OR kind NOT IN ('tool-call','diff'));
CREATE INDEX IF NOT EXISTS journal_items_producer_ordinal
  ON journal_items(session_id,epoch,producer_agent_id,kind,ordinal)
  WHERE hidden=0 AND producer_agent_id IS NOT NULL;
"#;

const ADDITIVE_COLUMNS: &[(&str, &str, &str)] = &[
    ("journal_items", "output_blob", "BLOB"),
    ("journal_items", "wire_blob", "BLOB"),
    ("journal_items", "item_owner_json", "TEXT"),
    ("journal_queue_cards", "item_owner_json", "TEXT"),
];

pub fn apply_writer_pragmas(conn: &Connection, is_new: bool) -> Result<(), JournalError> {
    if is_new {
        conn.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
    }
    conn.pragma_update(None, "busy_timeout", JOURNAL_BUSY_TIMEOUT_MS)?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    conn.pragma_update(None, "mmap_size", JOURNAL_MMAP_SIZE_BYTES)?;
    conn.pragma_update(None, "cache_size", JOURNAL_WRITER_CACHE_SIZE_KIB)?;
    conn.pragma_update(None, "temp_store", "MEMORY")?;
    conn.pragma_update(None, "journal_size_limit", JOURNAL_SIZE_LIMIT_BYTES)?;
    Ok(())
}

pub fn apply_reader_pragmas(conn: &Connection) -> Result<(), JournalError> {
    conn.pragma_update(None, "busy_timeout", JOURNAL_BUSY_TIMEOUT_MS)?;
    conn.pragma_update(None, "mmap_size", JOURNAL_MMAP_SIZE_BYTES)?;
    conn.pragma_update(None, "cache_size", JOURNAL_READER_CACHE_SIZE_KIB)?;
    conn.pragma_update(None, "temp_store", "MEMORY")?;
    conn.pragma_update(None, "query_only", "ON")?;
    Ok(())
}

/// Opens and migrates an `agent-session-domain.db` database matching Knotport's exact schema
/// (`user_version = 2`), additive columns, additive tables, triggers, and WAL PRAGMAs.
pub fn open_and_migrate_writer_db(path: &Path) -> Result<Connection, JournalError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
    )?;

    let stored: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if stored > JOURNAL_DOMAIN_SCHEMA_VERSION {
        return Err(JournalError::NewerSchemaReadOnly {
            stored,
            supported: JOURNAL_DOMAIN_SCHEMA_VERSION,
        });
    }

    apply_writer_pragmas(&conn, stored == 0)?;

    if stored < JOURNAL_DOMAIN_SCHEMA_VERSION {
        conn.execute_batch("BEGIN IMMEDIATE")?;
        let res = (|| -> Result<(), rusqlite::Error> {
            if stored < 1 {
                conn.execute_batch(JOURNAL_DOMAIN_SCHEMA_001)?;
                conn.execute_batch(JOURNAL_DOMAIN_SCHEMA_001_INDEXES)?;
            } else if stored == 1 {
                conn.execute_batch("ALTER TABLE journal_items ADD COLUMN wire_version INTEGER")?;
            }
            conn.pragma_update(None, "user_version", JOURNAL_DOMAIN_SCHEMA_VERSION)?;
            Ok(())
        })();
        match res {
            Ok(()) => conn.execute_batch("COMMIT")?,
            Err(err) => {
                let _ = conn.execute_batch("ROLLBACK");
                return Err(JournalError::Sqlite(err));
            }
        }
    }

    ensure_additive_columns(&conn)?;
    conn.execute_batch(JOURNAL_ADDITIVE_TABLES_SQL)?;
    Ok(conn)
}

fn ensure_additive_columns(conn: &Connection) -> Result<(), JournalError> {
    for &(table, col, col_type) in ADDITIVE_COLUMNS {
        let mut stmt = conn.prepare(&format!(
            "SELECT 1 FROM pragma_table_info('{table}') WHERE name=?1"
        ))?;
        let exists = stmt.exists([col])?;
        if !exists {
            conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {col} {col_type}"))?;
        }
    }
    Ok(())
}
