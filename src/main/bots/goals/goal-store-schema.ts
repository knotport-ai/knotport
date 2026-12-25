// bot-goals.sqlite: goals, their probes, the findings and proposals they gather, and the record of
// digests and triage runs. Apart from bot-items.sqlite, since findings are written far more often.
import type SyncDatabase from '../../sqlite/sync-database'
import {
  migrateSqliteSchema,
  type SqliteMigration,
  type SqliteSchemaAccess
} from '../../sqlite/sqlite-schema-write-floor'

const GOALS_STEP = `
CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('default','custom')),
  title TEXT NOT NULL,
  intent TEXT NOT NULL,
  autonomy TEXT NOT NULL CHECK(autonomy IN ('observe','prep','auto_safe')),
  status TEXT NOT NULL CHECK(status IN ('active','paused','archived')),
  cadence TEXT NOT NULL,
  scope TEXT NOT NULL,
  allowed_actions TEXT NOT NULL DEFAULT '[]',
  group_conversation_id TEXT,
  origin TEXT NOT NULL,
  observe_until INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX goals_one_default ON goals(bot_id) WHERE kind = 'default';
CREATE INDEX goals_of_bot ON goals(bot_id, created_at);

CREATE TABLE goal_probes (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  adapter TEXT NOT NULL,
  target TEXT NOT NULL,
  -- What was newest when the goal was made: nothing older is ever read back.
  watermark TEXT NOT NULL,
  watermark_at INTEGER NOT NULL,
  polled_at INTEGER NOT NULL,
  urgent_when TEXT NOT NULL DEFAULT '[]',
  backoff_until INTEGER,
  failures INTEGER NOT NULL DEFAULT 0,
  UNIQUE (goal_id, adapter, target)
);

CREATE TABLE goal_clusters (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  audience TEXT NOT NULL,
  -- The reference its findings share (a pull request, an issue, a commit, a thread).
  anchor TEXT,
  title TEXT,
  updated_at INTEGER NOT NULL,
  UNIQUE (bot_id, audience, anchor)
);

CREATE TABLE goal_findings (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  source TEXT NOT NULL,
  -- sha256 of the audience, the source and the fact's own stable id.
  dedupe_key TEXT NOT NULL,
  cluster_id TEXT REFERENCES goal_clusters(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  url TEXT,
  occurred_at INTEGER NOT NULL,
  first_seen_at INTEGER NOT NULL,
  last_reinforced_at INTEGER NOT NULL,
  reinforcements INTEGER NOT NULL DEFAULT 0,
  weight REAL NOT NULL,
  disclosure TEXT NOT NULL CHECK(disclosure IN ('L0','L1','L2')),
  audience TEXT NOT NULL,
  urgent_candidate INTEGER NOT NULL DEFAULT 0,
  -- When a triage run was handed it; null while it still waits for one.
  triaged_at INTEGER,
  state TEXT NOT NULL CHECK(state IN ('live','archived')),
  archived_at INTEGER,
  UNIQUE (bot_id, dedupe_key)
);
CREATE INDEX goal_findings_live ON goal_findings(bot_id, last_reinforced_at) WHERE state = 'live';
CREATE INDEX goal_findings_decay ON goal_findings(last_reinforced_at) WHERE state = 'live';
CREATE INDEX goal_findings_archived ON goal_findings(archived_at) WHERE state = 'archived';
CREATE INDEX goal_findings_pending ON goal_findings(bot_id, weight)
  WHERE state = 'live' AND triaged_at IS NULL;
CREATE INDEX goal_findings_cluster ON goal_findings(cluster_id);

CREATE TABLE goal_finding_links (
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  finding_id TEXT NOT NULL REFERENCES goal_findings(id) ON DELETE CASCADE,
  PRIMARY KEY (goal_id, finding_id)
);
CREATE INDEX goal_finding_links_finding ON goal_finding_links(finding_id);
-- A goal only ever holds findings of its own audience, whatever code writes the link.
CREATE TRIGGER goal_finding_links_audience BEFORE INSERT ON goal_finding_links
WHEN (SELECT audience FROM goal_findings WHERE id = NEW.finding_id) IS NOT
  (SELECT CASE WHEN group_conversation_id IS NULL THEN 'personal'
    ELSE 'group:' || group_conversation_id END FROM goals WHERE id = NEW.goal_id)
BEGIN
  SELECT RAISE(ABORT, 'goal_audience_mismatch');
END;

CREATE TABLE goal_proposals (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  cluster_id TEXT REFERENCES goal_clusters(id) ON DELETE SET NULL,
  proposal_key TEXT NOT NULL,
  title TEXT NOT NULL,
  why TEXT NOT NULL,
  ask TEXT NOT NULL,
  action_kind TEXT NOT NULL,
  auto_action TEXT,
  blast_radius TEXT NOT NULL,
  urgency TEXT NOT NULL CHECK(urgency IN ('digest','urgent')),
  rank REAL NOT NULL,
  state TEXT NOT NULL CHECK(state IN
    ('candidate','queued','presented','accepted','declined','expired','withdrawn','done')),
  item_uid TEXT,
  dispatch_id TEXT,
  worktree_id TEXT,
  digest_id TEXT,
  prep_state TEXT CHECK(prep_state IN ('running','ready','failed')),
  prep_attempts INTEGER NOT NULL DEFAULT 0,
  prep_failure TEXT,
  -- What the draft says: a reply to send, or a summary of the change.
  prepared_text TEXT,
  pr_url TEXT,
  -- When an urgent one stops being news and waits for a digest instead.
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  presented_at INTEGER,
  -- Presenting it may alert its owner. Decided before its item exists, so every client agrees.
  alerts INTEGER NOT NULL DEFAULT 0,
  resolved_at INTEGER,
  UNIQUE (goal_id, proposal_key)
);
CREATE INDEX goal_proposals_open ON goal_proposals(goal_id, state)
  WHERE state IN ('candidate','queued','presented');
CREATE INDEX goal_proposals_item ON goal_proposals(item_uid);
CREATE INDEX goal_proposals_cluster ON goal_proposals(cluster_id);

CREATE TABLE goal_proposal_evidence (
  proposal_id TEXT NOT NULL REFERENCES goal_proposals(id) ON DELETE CASCADE,
  finding_id TEXT NOT NULL REFERENCES goal_findings(id) ON DELETE CASCADE,
  PRIMARY KEY (proposal_id, finding_id)
);
CREATE INDEX goal_proposal_evidence_finding ON goal_proposal_evidence(finding_id);

CREATE TABLE goal_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id TEXT NOT NULL,
  goal_id TEXT REFERENCES goals(id) ON DELETE CASCADE,
  proposal_id TEXT,
  kind TEXT NOT NULL CHECK(kind IN
    ('not_now','less_like_this','auto_draft_next','accepted','dismissed_suggestion')),
  proposal_key TEXT,
  title TEXT NOT NULL,
  urgent INTEGER NOT NULL DEFAULT 0,
  actor TEXT NOT NULL,
  at INTEGER NOT NULL,
  consolidated INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX goal_feedback_goal ON goal_feedback(goal_id, at);
CREATE INDEX goal_feedback_owed ON goal_feedback(bot_id, id) WHERE consolidated = 0;

CREATE TABLE goal_suggestions (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  suggestion_key TEXT NOT NULL,
  title TEXT NOT NULL,
  intent TEXT NOT NULL,
  preview TEXT NOT NULL,
  draft TEXT NOT NULL,
  origin TEXT NOT NULL CHECK(origin IN ('shelf','pattern','item','chat')),
  state TEXT NOT NULL CHECK(state IN ('open','enabled','dismissed')),
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  -- A dismissed row stays for good, so the same suggestion never comes back.
  UNIQUE (bot_id, suggestion_key)
);

CREATE TABLE goal_digests (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  slot TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  delivered_at INTEGER,
  UNIQUE (bot_id, slot)
);

CREATE TABLE goal_triage_runs (
  session_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  trigger TEXT NOT NULL CHECK(trigger IN ('delta','urgent','manual','suggestions')),
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  error TEXT,
  findings_in INTEGER NOT NULL,
  proposals_out INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX goal_triage_runs_bot ON goal_triage_runs(bot_id, started_at);
`

const GOAL_MIGRATIONS: readonly SqliteMigration[] = [{ sql: GOALS_STEP, raisesWriteFloor: true }]

export function migrateGoals(db: SyncDatabase): SqliteSchemaAccess {
  return migrateSqliteSchema(db, GOAL_MIGRATIONS)
}
