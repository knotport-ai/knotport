/** Who may use which connector, and the external agents attached to this host. */
export const CONNECTOR_GRANT_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS bot_connector_permissions (
    bot_id TEXT NOT NULL,
    connector_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    allowed_repos_json TEXT,
    updated_at INTEGER NOT NULL,
    principal_type TEXT NOT NULL DEFAULT 'bot',
    scope_json TEXT,
    origin TEXT NOT NULL DEFAULT 'explicit',
    PRIMARY KEY (bot_id, connector_id)
  );

  CREATE TABLE IF NOT EXISTS connector_grant_seeds (
    principal_key TEXT PRIMARY KEY,
    seeded_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS connector_grant_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS connector_external_clients (
    id TEXT PRIMARY KEY,
    agent TEXT NOT NULL,
    label TEXT NOT NULL,
    transport TEXT NOT NULL,
    config_path TEXT,
    entry_name TEXT,
    entry_proof_json TEXT,
    token_hash TEXT NOT NULL,
    yields_json TEXT,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER,
    revoked_at INTEGER
  );
`
