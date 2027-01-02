// SQLite schema and migrations for per-account direct and unified group chat.
import type SyncDatabase from '../../sqlite/sync-database'

export const CHAT_STORE_SCHEMA_VERSION = 11

export const CHAT_STORE_DDL = `
CREATE TABLE IF NOT EXISTS sync_head (
  account TEXT PRIMARY KEY,
  cursor TEXT NOT NULL,
  stream_seq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS conversation (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'direct',
  peer_account_id TEXT,
  peer_active INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  last_seq INTEGER NOT NULL DEFAULT 0,
  delivered_seq INTEGER NOT NULL DEFAULT 0,
  read_seq INTEGER NOT NULL DEFAULT 0,
  acked_delivered_seq INTEGER NOT NULL DEFAULT 0,
  acked_read_seq INTEGER NOT NULL DEFAULT 0,
  peer_delivered_seq INTEGER NOT NULL DEFAULT 0,
  peer_read_seq INTEGER NOT NULL DEFAULT 0,
  read_outbox_seq INTEGER NOT NULL DEFAULT 0,
  history_floor_seq INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  group_title TEXT,
  group_avatar_asset TEXT,
  speaking_mode TEXT NOT NULL DEFAULT 'when_mentioned',
  origin TEXT NOT NULL DEFAULT 'native',
  sync_state TEXT NOT NULL DEFAULT 'synced',
  client_operation_id TEXT,
  folder_workspace_id TEXT,
  closed_at TEXT,
  closed_by_account_id TEXT,
  sidebar_order INTEGER,
  muted_until TEXT,
  marked_unread_at TEXT,
  preferences_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS replaced_direct_chat (
  old_id TEXT PRIMARY KEY,
  new_id TEXT NOT NULL,
  slot INTEGER NOT NULL UNIQUE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversation_direct_peer
  ON conversation(peer_account_id)
  WHERE kind = 'direct' AND peer_account_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS conversation_member (
  conv_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  membership_state TEXT NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1,
  last_delivered_seq INTEGER NOT NULL DEFAULT 0,
  last_read_seq INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  left_at TEXT,
  PRIMARY KEY (conv_id, account_id)
);

CREATE TABLE IF NOT EXISTS conversation_bot_member (
  conv_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  owner_account_id TEXT NOT NULL,
  invited_by_account_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar_descriptor_json TEXT NOT NULL,
  agent_kind TEXT NOT NULL,
  access_scope TEXT NOT NULL DEFAULT 'participant_conversations',
  mentionable_by TEXT NOT NULL DEFAULT 'members',
  speaking_mode TEXT NOT NULL DEFAULT 'conversation',
  membership_state TEXT NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1,
  host_online INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  left_at TEXT,
  PRIMARY KEY (conv_id, bot_id)
);

CREATE TABLE IF NOT EXISTS group_bot_session_binding (
  conv_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  PRIMARY KEY (conv_id, bot_id)
);

CREATE TABLE IF NOT EXISTS message_tombstone (
  server_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS message (
  conv_id TEXT NOT NULL,
  client_id TEXT PRIMARY KEY,
  server_id TEXT,
  server_seq INTEGER,
  local_order INTEGER NOT NULL,
  sender TEXT NOT NULL,
  sender_kind TEXT NOT NULL DEFAULT 'person',
  sender_bot_id TEXT,
  kind TEXT NOT NULL DEFAULT 'text',
  body TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  edited_at TEXT,
  body_format TEXT,
  mentions_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  state TEXT NOT NULL,
  failure_reason TEXT,
  failed_bots_json TEXT,
  reply_to_message_id TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_message_conv_seq
  ON message(conv_id, server_seq)
  WHERE server_seq IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_message_conv_local
  ON message(conv_id, local_order);

CREATE TABLE IF NOT EXISTS outbox (
  client_id TEXT PRIMARY KEY,
  conv_id TEXT NOT NULL,
  local_order INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_outbox_conv_order
  ON outbox(conv_id, local_order);

CREATE TABLE IF NOT EXISTS group_create_outbox (
  conv_id TEXT PRIMARY KEY,
  client_operation_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS legacy_bot_group_migration (
  legacy_group_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL UNIQUE,
  migrated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delegation (
  id TEXT PRIMARY KEY,
  conv_id TEXT NOT NULL,
  origin_message_id TEXT NOT NULL UNIQUE,
  client_operation_id TEXT NOT NULL,
  from_kind TEXT NOT NULL,
  from_account_id TEXT NOT NULL,
  from_bot_id TEXT,
  to_kind TEXT NOT NULL,
  to_account_id TEXT NOT NULL,
  to_bot_id TEXT,
  passed_from_bot_id TEXT,
  purpose TEXT NOT NULL,
  subject TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  pass_to_owner INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL,
  resume_to TEXT,
  question_text TEXT,
  question_asker_kind TEXT,
  question_asker_id TEXT,
  result_text TEXT,
  result_attachment_ids_json TEXT NOT NULL DEFAULT '[]',
  decline_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  settled_at TEXT,
  discussion_json TEXT,
  item_number INTEGER
);

CREATE INDEX IF NOT EXISTS idx_delegation_conv
  ON delegation(conv_id, created_at DESC, id DESC);
`

type AlteredTable = 'conversation' | 'delegation' | 'message'

/** What tables made by an older version lack. */
const ADDED_COLUMNS: readonly (readonly [table: AlteredTable, column: string, type: string])[] = [
  ['conversation', 'muted_until', 'TEXT'],
  ['conversation', 'preferences_version', 'INTEGER NOT NULL DEFAULT 0'],
  ['message', 'version', 'INTEGER NOT NULL DEFAULT 0'],
  ['message', 'edited_at', 'TEXT'],
  ['message', 'body_format', 'TEXT'],
  ['delegation', 'discussion_json', 'TEXT'],
  ['delegation', 'item_number', 'INTEGER'],
  ['message', 'reply_to_message_id', 'TEXT'],
  ['message', 'failed_bots_json', 'TEXT'],
  ['conversation', 'marked_unread_at', 'TEXT'],
  ['conversation', 'created_at', 'TEXT']
]

function columnNames(db: SyncDatabase, table: AlteredTable) {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all()
  return new Set(rows.map((row) => String(row.name)))
}

export function migrateChatStoreSchema(db: SyncDatabase): void {
  const versionRow = db.prepare('PRAGMA user_version').get()
  const currentVersion = Number(versionRow?.user_version ?? 0)
  const hasConversation = Boolean(
    db
      .prepare(
        "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'conversation'"
      )
      .get()
  )
  if (hasConversation && currentVersion < 2) {
    db.exec('BEGIN')
    try {
      db.exec(`
        ALTER TABLE conversation RENAME TO conversation_v1;
        CREATE TABLE conversation (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL DEFAULT 'direct',
          peer_account_id TEXT,
          peer_active INTEGER NOT NULL DEFAULT 1,
          version INTEGER NOT NULL DEFAULT 1,
          last_seq INTEGER NOT NULL DEFAULT 0,
          delivered_seq INTEGER NOT NULL DEFAULT 0,
          read_seq INTEGER NOT NULL DEFAULT 0,
          acked_delivered_seq INTEGER NOT NULL DEFAULT 0,
          acked_read_seq INTEGER NOT NULL DEFAULT 0,
          peer_delivered_seq INTEGER NOT NULL DEFAULT 0,
          peer_read_seq INTEGER NOT NULL DEFAULT 0,
          read_outbox_seq INTEGER NOT NULL DEFAULT 0,
          history_floor_seq INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL,
          group_title TEXT,
          group_avatar_asset TEXT,
          speaking_mode TEXT NOT NULL DEFAULT 'when_mentioned',
          origin TEXT NOT NULL DEFAULT 'native',
          sync_state TEXT NOT NULL DEFAULT 'synced',
          client_operation_id TEXT,
          folder_workspace_id TEXT,
          closed_at TEXT,
          closed_by_account_id TEXT,
          sidebar_order INTEGER
        );
        INSERT INTO conversation (
          id, kind, peer_account_id, peer_active, version, last_seq,
          delivered_seq, read_seq, acked_delivered_seq, acked_read_seq,
          peer_delivered_seq, peer_read_seq, read_outbox_seq, history_floor_seq, updated_at
        )
        SELECT
          id, 'direct', peer_account_id, peer_active, version, last_seq,
          delivered_seq, read_seq, acked_delivered_seq, acked_read_seq,
          peer_delivered_seq, peer_read_seq, read_outbox_seq, history_floor_seq, updated_at
        FROM conversation_v1;
        DROP TABLE conversation_v1;
      `)
      const msgCols = columnNames(db, 'message')
      if (!msgCols.has('sender_kind')) {
        db.exec("ALTER TABLE message ADD COLUMN sender_kind TEXT NOT NULL DEFAULT 'person'")
      }
      if (!msgCols.has('sender_bot_id')) {
        db.exec('ALTER TABLE message ADD COLUMN sender_bot_id TEXT')
      }
      if (!msgCols.has('kind')) {
        db.exec("ALTER TABLE message ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'")
      }
      if (!msgCols.has('mentions_json')) {
        db.exec("ALTER TABLE message ADD COLUMN mentions_json TEXT NOT NULL DEFAULT '[]'")
      }
      if (!msgCols.has('metadata_json')) {
        db.exec("ALTER TABLE message ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'")
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  db.exec(CHAT_STORE_DDL)
  if (currentVersion < CHAT_STORE_SCHEMA_VERSION) {
    for (const [table, column, type] of ADDED_COLUMNS) {
      if (!columnNames(db, table).has(column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
      }
    }
  }
  db.pragma(`user_version = ${CHAT_STORE_SCHEMA_VERSION}`)
}
