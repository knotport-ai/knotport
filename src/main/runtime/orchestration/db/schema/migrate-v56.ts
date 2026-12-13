// v56: extend `bot_requests` so requests can target either a Bot or a person account and link
// directly to `cloud_chat_delegations.delegation_id` (Phase 6b).
import type { OrchestrationDb } from '../orchestration-db'

export function migrateV56(this: OrchestrationDb, current: number): void {
  if (current >= 56) {
    return
  }
  const hasTable = Boolean(
    this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bot_requests'")
      .get()
  )
  if (!hasTable) {
    return
  }
  const cols = new Set(
    this.db
      .prepare('PRAGMA table_info(bot_requests)')
      .all()
      .map((c) => String(c.name))
  )
  if (cols.has('to_account_id') && cols.has('delegation_id') && cols.has('from_account_id')) {
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_bot_requests_delegation
        ON bot_requests(delegation_id)
        WHERE delegation_id IS NOT NULL;
    `)
    return
  }
  const hasTakenBy = cols.has('taken_by')
  const hasAwaiting = cols.has('awaiting')
  const hasSendKey = cols.has('send_key')
  this.db.exec(`
    CREATE TABLE bot_requests_v56 (
      message_id      TEXT PRIMARY KEY,
      root_key        TEXT NOT NULL,
      from_bot_id     TEXT,
      from_account_id TEXT,
      to_bot_id       TEXT,
      to_account_id   TEXT,
      delegation_id   TEXT,
      purpose         TEXT NOT NULL CHECK(purpose IN ('status', 'handoff', 'question')),
      depth           INTEGER NOT NULL,
      record          TEXT NOT NULL,
      created_at      TEXT NOT NULL DEFAULT (datetime('now')),
      send_key        TEXT,
      taken_by        TEXT,
      awaiting        INTEGER,
      CHECK ((to_bot_id IS NOT NULL) <> (to_account_id IS NOT NULL))
    );
    INSERT INTO bot_requests_v56 (
      message_id, root_key, from_bot_id, from_account_id, to_bot_id, to_account_id,
      delegation_id, purpose, depth, record, created_at, send_key, taken_by, awaiting
    )
    SELECT
      message_id, root_key, from_bot_id, NULL, to_bot_id, NULL,
      NULL, purpose, depth, record, created_at,
      ${hasSendKey ? 'send_key' : 'NULL'},
      ${hasTakenBy ? 'taken_by' : 'NULL'},
      ${hasAwaiting ? 'awaiting' : 'NULL'}
    FROM bot_requests;
    DROP TABLE bot_requests;
    ALTER TABLE bot_requests_v56 RENAME TO bot_requests;
    CREATE INDEX IF NOT EXISTS idx_bot_requests_pair
      ON bot_requests(from_bot_id, to_bot_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_bot_requests_send
      ON bot_requests(send_key);
    CREATE INDEX IF NOT EXISTS idx_bot_requests_awaiting
      ON bot_requests(taken_by)
      WHERE awaiting = 1;
    CREATE INDEX IF NOT EXISTS idx_bot_requests_delegation
      ON bot_requests(delegation_id)
      WHERE delegation_id IS NOT NULL;
  `)
}
