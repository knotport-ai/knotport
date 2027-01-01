// The owner's rhythm and the alerts kept back for them, as tables of bot-goals.sqlite that belong to
// this computer and not to a bot. Times and totals only: nothing of a message is written here but the
// line an alert itself would have shown.
import type { SqliteMigration } from '../sqlite/sqlite-schema-write-floor'

const ATTENTION_STEP = `
CREATE TABLE attention_rhythm (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- Nothing from before this is ever learned from: when the owner last had everything forgotten.
  learn_from INTEGER NOT NULL DEFAULT 0,
  -- How far each source was read. Empty: from the start.
  cursors TEXT NOT NULL DEFAULT '{}',
  profile TEXT,
  time_zone TEXT,
  zone_changed_at INTEGER
);
INSERT INTO attention_rhythm (id) VALUES (1);

-- What the owner did, counted by five minutes. 'offset' is the minutes this computer's clock was ahead
-- of UTC then.
CREATE TABLE attention_signals (
  kind TEXT NOT NULL CHECK(kind IN ('active','decided','asked','answered_soon','present')),
  slot INTEGER NOT NULL,
  offset INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (kind, slot)
) WITHOUT ROWID;

-- Every alert that went out or waited, without what it said.
CREATE TABLE attention_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  category TEXT NOT NULL,
  blocking TEXT NOT NULL,
  deadline_at INTEGER,
  tell_by INTEGER,
  owner_asked INTEGER NOT NULL DEFAULT 0,
  -- When the quiet hours its bot was in then were to end.
  quiet_until INTEGER,
  -- Whether this computer was away then. Written only while the owner lets its use be recorded; null
  -- otherwise, and when it couldn't be told.
  away INTEGER,
  held INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX attention_alerts_at ON attention_alerts(at);

-- One card for what waited. It stays until the owner closes it or has dealt with all of it.
CREATE TABLE attention_wakes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  reason TEXT NOT NULL,
  -- The ways its banner has still to go out by. Each is taken off once it did; a restart that comes first
  -- sends that one again, under the same id.
  desktop INTEGER NOT NULL DEFAULT 0,
  phone INTEGER NOT NULL DEFAULT 0
);

-- An alert kept back, under its own id: twice the same one waits once. Written before it is kept from
-- going out, and deleted only after it did or was dealt with.
CREATE TABLE attention_holds (
  id TEXT PRIMARY KEY,
  -- Greater each time it comes anew, so nothing done about an earlier one ever takes a later one away.
  version INTEGER NOT NULL,
  category TEXT NOT NULL,
  blocking TEXT NOT NULL,
  reason TEXT NOT NULL,
  -- Where it would have shown by itself, and has still to. When it is given out it shows nowhere else.
  desktop INTEGER NOT NULL,
  phone INTEGER NOT NULL,
  -- Since when somebody has it all the same, by itself or named by a card's banner, by another way or on
  -- another phone: once it ran out, the rest are not told. Null: nobody does.
  announced_at INTEGER,
  title TEXT NOT NULL,
  detail TEXT,
  -- Where it opens, and what tells that it was dealt with.
  target TEXT NOT NULL,
  held_at INTEGER NOT NULL,
  release_at INTEGER NOT NULL,
  -- When it can no longer be answered, and by when to tell of it if not the usual hour before.
  deadline_at INTEGER,
  tell_by INTEGER,
  -- The card that gave it to the owner. Null: it still waits.
  wake_id INTEGER REFERENCES attention_wakes(id) ON DELETE CASCADE
);
CREATE INDEX attention_holds_wake ON attention_holds(wake_id);
`

// Tables of their own that an older build never reads, so it may go on writing the file.
export const ATTENTION_MIGRATION: SqliteMigration = { sql: ATTENTION_STEP, raisesWriteFloor: false }

/** Previews of this version made the tables without it, and a step they took is never run again. */
const ANNOUNCED_AT_STEP = 'ALTER TABLE attention_holds ADD COLUMN announced_at INTEGER'

export const ANNOUNCED_AT_MIGRATION: SqliteMigration = {
  sql: ANNOUNCED_AT_STEP,
  apply: (db) => {
    const has = db.prepare(
      "SELECT 1 FROM pragma_table_info('attention_holds') WHERE name = 'announced_at'"
    )
    if (!has.get()) {
      db.exec(ANNOUNCED_AT_STEP)
    }
  },
  // Null says what an older build knows: nothing.
  raisesWriteFloor: false
}
