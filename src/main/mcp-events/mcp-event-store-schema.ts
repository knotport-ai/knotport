// mcp-events.sqlite: the servers whose events this host may take, what it subscribed to, the events it
// received, and how far each consumer has read. Steps are only ever added.
import type SyncDatabase from '../sqlite/sync-database'
import {
  migrateSqliteSchema,
  type SqliteMigration,
  type SqliteSchemaAccess
} from '../sqlite/sqlite-schema-write-floor'

const INBOX_STEP = `
CREATE TABLE mcp_event_sources (
  source_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  server_id TEXT NOT NULL,
  principal_key TEXT NOT NULL,
  -- At most one principal of a server is signed in, and nothing is read for any other.
  signed_in INTEGER NOT NULL DEFAULT 0,
  -- Counts this principal's sign-ins, so what an earlier one started is told apart.
  generation INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 0,
  supported INTEGER,
  last_list_at INTEGER,
  last_error TEXT,
  UNIQUE(kind, server_id, principal_key)
);

CREATE TABLE mcp_event_subscriptions (
  sub_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES mcp_event_sources(source_id) ON DELETE CASCADE,
  event_name TEXT NOT NULL,
  args_json TEXT NOT NULL,
  cursor TEXT,
  cursor_saved_at INTEGER,
  delivery_mode TEXT,
  state TEXT NOT NULL DEFAULT 'active',
  -- The longest of its consumers' own, kept with each write to them.
  max_age_ms INTEGER,
  ref_count INTEGER NOT NULL DEFAULT 0,
  last_event_at INTEGER,
  last_gap_at INTEGER,
  last_error TEXT,
  -- When a consumer last took it or the last one let it go, so one nothing uses can be dropped.
  held_at INTEGER NOT NULL,
  -- The newest row the limits removed: a consumer still behind it missed something.
  pruned_row_id INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX mcp_event_subscriptions_of_source ON mcp_event_subscriptions(source_id);

CREATE TABLE mcp_event_inbox (
  row_id INTEGER PRIMARY KEY AUTOINCREMENT,
  sub_id TEXT NOT NULL REFERENCES mcp_event_subscriptions(sub_id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  event_id TEXT,
  event_name TEXT NOT NULL,
  occurred_at INTEGER,
  received_at INTEGER NOT NULL,
  -- How old the event was on arrival, by its server's clock.
  age_ms INTEGER NOT NULL DEFAULT 0,
  -- Null for a gap, and for an event whose data was over the limit.
  data_json TEXT,
  tainted INTEGER NOT NULL DEFAULT 1 CHECK(tainted = 1),
  UNIQUE(sub_id, event_id)
);
CREATE INDEX mcp_event_inbox_of_subscription ON mcp_event_inbox(sub_id, row_id);

CREATE TABLE mcp_event_consumers (
  consumer_id TEXT NOT NULL,
  sub_id TEXT NOT NULL REFERENCES mcp_event_subscriptions(sub_id) ON DELETE CASCADE,
  last_row_id INTEGER NOT NULL DEFAULT 0,
  -- Rows older than this are not handed to it; null takes them all.
  max_age_ms INTEGER,
  PRIMARY KEY (consumer_id, sub_id)
) WITHOUT ROWID;
CREATE INDEX mcp_event_consumers_of_subscription ON mcp_event_consumers(sub_id);
`

const MCP_EVENT_MIGRATIONS: readonly SqliteMigration[] = [
  { sql: INBOX_STEP, raisesWriteFloor: true }
]

export function migrateMcpEvents(db: SyncDatabase): SqliteSchemaAccess {
  return migrateSqliteSchema(db, MCP_EVENT_MIGRATIONS)
}
