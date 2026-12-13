export const P2P_STORE_SCHEMA_VERSION = 2

export const P2P_STORE_DDL = `
CREATE TABLE IF NOT EXISTS p2p_identity (
  endpoint_id TEXT PRIMARY KEY,
  identity_ed25519_pub TEXT NOT NULL,
  identity_x25519_pub TEXT NOT NULL,
  signed_prekey_id INTEGER NOT NULL,
  signed_prekey_pub TEXT NOT NULL,
  signed_prekey_sig TEXT NOT NULL,
  secrets_sealed TEXT NOT NULL,
  relay_hints_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS p2p_peer_identities (
  peer_endpoint_id TEXT PRIMARY KEY,
  identity_ed25519_pub TEXT NOT NULL,
  identity_x25519_pub TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  trust_state TEXT NOT NULL CHECK (trust_state IN ('TOFU_PINNED', 'VERIFIED', 'KEY_CHANGED')),
  observed_new_ed25519_pub TEXT,
  relay_hints_json TEXT NOT NULL DEFAULT '[]',
  verified_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS p2p_ratchet_sessions (
  peer_endpoint_id TEXT PRIMARY KEY,
  state_sealed TEXT NOT NULL,
  generation INTEGER NOT NULL DEFAULT 1,
  send_seq INTEGER NOT NULL DEFAULT 0,
  recv_seq INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS p2p_private_messages (
  message_id TEXT PRIMARY KEY,
  peer_endpoint_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('outgoing', 'incoming')),
  sender_endpoint_id TEXT NOT NULL,
  recipient_endpoint_id TEXT NOT NULL,
  body TEXT NOT NULL,
  reply_to_message_id TEXT,
  thread_id TEXT,
  sender_kind TEXT NOT NULL DEFAULT 'person',
  mentions_json TEXT,
  bot_meta_json TEXT,
  envelope_id TEXT NOT NULL UNIQUE,
  delivery_state TEXT NOT NULL CHECK (delivery_state IN ('queued_offline', 'sent', 'received')),
  transport TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_p2p_private_messages_peer_time
  ON p2p_private_messages(peer_endpoint_id, created_at);

CREATE TABLE IF NOT EXISTS p2p_private_outbox (
  envelope_id TEXT PRIMARY KEY,
  peer_endpoint_id TEXT NOT NULL,
  message_id TEXT,
  envelope_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_p2p_private_outbox_peer_created
  ON p2p_private_outbox(peer_endpoint_id, created_at);

CREATE TABLE IF NOT EXISTS p2p_received_envelopes (
  envelope_id TEXT PRIMARY KEY,
  peer_endpoint_id TEXT NOT NULL,
  received_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS p2p_private_bot_permissions (
  peer_endpoint_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  owner_endpoint_id TEXT NOT NULL,
  bot_name TEXT NOT NULL,
  mentionable_by TEXT NOT NULL CHECK (mentionable_by IN ('owner', 'members')),
  avatar_json TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (peer_endpoint_id, bot_id)
);
`

export const P2P_SQL = {
  selectLocalIdentity: `SELECT endpoint_id, identity_ed25519_pub, identity_x25519_pub, signed_prekey_id,
    signed_prekey_pub, signed_prekey_sig, secrets_sealed, relay_hints_json, created_at, updated_at
    FROM p2p_identity LIMIT 1`,
  upsertLocalIdentity: `INSERT INTO p2p_identity (
    endpoint_id, identity_ed25519_pub, identity_x25519_pub, signed_prekey_id,
    signed_prekey_pub, signed_prekey_sig, secrets_sealed, relay_hints_json, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(endpoint_id) DO UPDATE SET
    identity_ed25519_pub = excluded.identity_ed25519_pub,
    identity_x25519_pub = excluded.identity_x25519_pub,
    signed_prekey_id = excluded.signed_prekey_id,
    signed_prekey_pub = excluded.signed_prekey_pub,
    signed_prekey_sig = excluded.signed_prekey_sig,
    secrets_sealed = excluded.secrets_sealed,
    relay_hints_json = excluded.relay_hints_json,
    updated_at = excluded.updated_at`,
  selectPeerIdentity: `SELECT peer_endpoint_id, identity_ed25519_pub, identity_x25519_pub, fingerprint,
    trust_state, observed_new_ed25519_pub, relay_hints_json, verified_at, updated_at
    FROM p2p_peer_identities WHERE peer_endpoint_id = ?`,
  upsertPeerIdentity: `INSERT INTO p2p_peer_identities (
    peer_endpoint_id, identity_ed25519_pub, identity_x25519_pub, fingerprint,
    trust_state, observed_new_ed25519_pub, relay_hints_json, verified_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(peer_endpoint_id) DO UPDATE SET
    identity_ed25519_pub = excluded.identity_ed25519_pub,
    identity_x25519_pub = excluded.identity_x25519_pub,
    fingerprint = excluded.fingerprint,
    trust_state = excluded.trust_state,
    observed_new_ed25519_pub = excluded.observed_new_ed25519_pub,
    relay_hints_json = excluded.relay_hints_json,
    verified_at = excluded.verified_at,
    updated_at = excluded.updated_at`,
  upsertRatchet: `INSERT INTO p2p_ratchet_sessions (
    peer_endpoint_id, state_sealed, generation, send_seq, recv_seq, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(peer_endpoint_id) DO UPDATE SET
    state_sealed = excluded.state_sealed,
    generation = excluded.generation,
    send_seq = excluded.send_seq,
    recv_seq = excluded.recv_seq,
    updated_at = excluded.updated_at`,
  insertOutbox: `INSERT INTO p2p_private_outbox (
    envelope_id, peer_endpoint_id, message_id, envelope_json, attempts, last_error, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 0, NULL, ?, ?)`,
  insertMessage: `INSERT INTO p2p_private_messages (
    message_id, peer_endpoint_id, direction, sender_endpoint_id, recipient_endpoint_id,
    body, reply_to_message_id, thread_id, sender_kind, mentions_json, bot_meta_json,
    envelope_id, delivery_state, transport, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  selectOutboxForPeer: `SELECT envelope_id, peer_endpoint_id, message_id, envelope_json, attempts, last_error,
    created_at, updated_at FROM p2p_private_outbox WHERE peer_endpoint_id = ? ORDER BY created_at ASC`,
  selectMessagesForPeer: `SELECT message_id, peer_endpoint_id, direction, sender_endpoint_id, recipient_endpoint_id,
    body, reply_to_message_id, thread_id, sender_kind, mentions_json, bot_meta_json,
    envelope_id, delivery_state, transport, created_at
    FROM p2p_private_messages WHERE peer_endpoint_id = ? ORDER BY created_at ASC LIMIT ?`,
  selectBotPermissionsForPeer: `SELECT peer_endpoint_id, bot_id, owner_endpoint_id, bot_name,
    mentionable_by, avatar_json, updated_at
    FROM p2p_private_bot_permissions WHERE peer_endpoint_id = ? ORDER BY updated_at ASC`,
  selectBotPermission: `SELECT peer_endpoint_id, bot_id, owner_endpoint_id, bot_name,
    mentionable_by, avatar_json, updated_at
    FROM p2p_private_bot_permissions WHERE peer_endpoint_id = ? AND bot_id = ?`,
  upsertBotPermission: `INSERT INTO p2p_private_bot_permissions (
    peer_endpoint_id, bot_id, owner_endpoint_id, bot_name, mentionable_by, avatar_json, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(peer_endpoint_id, bot_id) DO UPDATE SET
    owner_endpoint_id = excluded.owner_endpoint_id,
    bot_name = excluded.bot_name,
    mentionable_by = excluded.mentionable_by,
    avatar_json = excluded.avatar_json,
    updated_at = excluded.updated_at`
} as const

export function ensurePrivateMessageMetadataColumns(db: {
  prepare: (sql: string) => { all: () => unknown[] }
  exec: (sql: string) => unknown
}): void {
  const cols = new Set(
    db
      .prepare(`PRAGMA table_info(p2p_private_messages)`)
      .all()
      .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
      .map((col) => String(col.name))
  )
  if (!cols.has('sender_kind')) {
    db.exec(
      `ALTER TABLE p2p_private_messages ADD COLUMN sender_kind TEXT NOT NULL DEFAULT 'person'`
    )
  }
  if (!cols.has('mentions_json')) {
    db.exec(`ALTER TABLE p2p_private_messages ADD COLUMN mentions_json TEXT`)
  }
  if (!cols.has('bot_meta_json')) {
    db.exec(`ALTER TABLE p2p_private_messages ADD COLUMN bot_meta_json TEXT`)
  }
  if (!cols.has('thread_id')) {
    db.exec(`ALTER TABLE p2p_private_messages ADD COLUMN thread_id TEXT`)
  }
}
