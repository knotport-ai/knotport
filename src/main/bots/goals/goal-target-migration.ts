// The step that has a proposal say what it is about and which bot does it. An earlier Knotport kept a look's
// link only in its text, after its reason. That is worth showing and no more: the row is never taken for the
// same thing as another, nor ended because of what the link opens.
import type SyncDatabase from '../../sqlite/sync-database'
import type { SqliteMigration } from '../../sqlite/sqlite-schema-write-floor'
import { keptLink } from './goal-link'
import { isOneThing, targetOfLink } from './goal-target'

const ADDRESS = /https?:\/\/[^\s<>"'`]+/gi

/** The link a look's suggestion ended its reason with, when that is the only address it gives. */
export function linkOfSuggestion(said: { title: string; why: string; ask: string }): string | null {
  const link = /(?:^|\s)(https?:\/\/[^\s<>"'`]+)$/i.exec(said.why)?.[1]
  if (!link) {
    return null
  }
  const target = targetOfLink(link)
  const named = `${said.title}\n${said.why}\n${said.ask}`.match(ADDRESS) ?? []
  // The same thing written another way is no second one; what ends a sentence is not part of one.
  const agrees = named.every(
    (address) => targetOfLink(address.replace(/[.,;:!?)\]}]+$/, '')) === target
  )
  return isOneThing(target) && agrees ? keptLink(link) : null
}

/** Keeps what its text gives as the address it is about. Where the row already says what it is about, and
 *  the address opens just that, it is that one's. Elsewhere a text proves nothing: what an address in it
 *  is there for is anyone's guess, so it is only shown, and the row still says nothing of what it is about,
 *  which is what anything done to it, or to another for it, goes by. */
function backfillProposalLinks(db: SyncDatabase): void {
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.why, p.ask, p.created_at, p.scope_key FROM goal_proposals p
         JOIN goals g ON g.id = p.goal_id
        WHERE g.kind = 'default' AND p.action_kind = 'suggest'
          AND p.id NOT IN (SELECT proposal_id FROM goal_proposal_evidence)`
    )
    .all()
  const keep = db.prepare(
    'INSERT OR IGNORE INTO goal_proposal_links (proposal_id, url, at) VALUES (?, ?, ?)'
  )
  const mark = db.prepare('UPDATE goal_proposals SET links_weak = 1 WHERE id = ?')
  for (const row of rows) {
    const link = linkOfSuggestion({
      title: String(row.title),
      why: String(row.why),
      ask: String(row.ask)
    })
    const known = row.scope_key
    if (!link || (known !== null && known !== targetOfLink(link))) {
      continue
    }
    keep.run(String(row.id), link, Number(row.created_at))
    if (known === null) {
      mark.run(String(row.id))
    }
  }
}

const TARGET_STEP = `
-- The bot that starts on it once its owner says yes, where that is not the bot that proposed it.
ALTER TABLE goal_proposals ADD COLUMN assignee_bot_id TEXT;
-- The open item that already did the same, which is why this one ended.
ALTER TABLE goal_proposals ADD COLUMN covered_item_uid TEXT;
-- The kind of work it asks for: a review of a pull request and a fix to it are two pieces of work.
ALTER TABLE goal_proposals ADD COLUMN work_kind TEXT;
-- Its links were read out of its text by this step: shown, and proof of nothing.
ALTER TABLE goal_proposals ADD COLUMN links_weak INTEGER NOT NULL DEFAULT 0;
-- What its item closes with once Knotport ended it by itself. That item closes only while nobody touched it.
ALTER TABLE goal_proposals ADD COLUMN end_note TEXT;
-- What Knotport said on its item instead, where its owner had acted on it.
ALTER TABLE goal_proposals ADD COLUMN conflict_note TEXT;
-- Its number in the count of starts, taken when it was said yes to and again once its item was there.
ALTER TABLE goal_proposals ADD COLUMN start_seq INTEGER NOT NULL DEFAULT 0;
-- That count. The items are another file, so whoever reads them first notes how far it had come.
CREATE TABLE goal_start_clock (id INTEGER PRIMARY KEY CHECK(id = 1), seq INTEGER NOT NULL);
INSERT INTO goal_start_clock (id, seq) VALUES (1, 0);
-- The proposals its owner said yes to in it that no item was started for yet, as a list. Null before that.
ALTER TABLE goal_plans ADD COLUMN unstarted TEXT;
CREATE INDEX goal_proposals_scope ON goal_proposals(scope_key) WHERE scope_key IS NOT NULL;
CREATE INDEX goal_proposals_conflict ON goal_proposals(id) WHERE conflict_note IS NOT NULL;
CREATE INDEX goal_proposals_assignee ON goal_proposals(assignee_bot_id)
  WHERE assignee_bot_id IS NOT NULL;
-- The addresses it is about: its own first, then every other one the same thing was seen under. \`at\` is
-- when that was, by its own time where it has one, so naming an old run again never makes it news. \`bot_id\`
-- is the bot that saw it there, where that is not the bot that proposed it: a bot reads only its own.
CREATE TABLE goal_proposal_links (
  proposal_id TEXT NOT NULL REFERENCES goal_proposals(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  at INTEGER NOT NULL,
  bot_id TEXT,
  PRIMARY KEY (proposal_id, url)
);
`

/** An older build would start one under the bot that proposed it, whichever bot its card names. */
export const TARGET_MIGRATION: SqliteMigration = {
  sql: TARGET_STEP,
  apply: (db) => {
    db.exec(TARGET_STEP)
    backfillProposalLinks(db)
  },
  raisesWriteFloor: true
}
