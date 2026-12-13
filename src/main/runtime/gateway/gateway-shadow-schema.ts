export const gatewayShadowSchema = `
  CREATE TABLE IF NOT EXISTS gateway_meta (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    gateway_id TEXT NOT NULL,
    sequence INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS gateway_projection (
    scope TEXT NOT NULL,
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    record TEXT NOT NULL,
    PRIMARY KEY (scope, kind, id)
  );
  CREATE TABLE IF NOT EXISTS gateway_events (
    sequence INTEGER PRIMARY KEY,
    event_id TEXT NOT NULL UNIQUE,
    change TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS gateway_occurrences (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS gateway_started_tasks (
    session_id TEXT PRIMARY KEY,
    client_message_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    task TEXT NOT NULL,
    settled INTEGER NOT NULL DEFAULT 0
  );
`
