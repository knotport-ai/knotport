import {
  isAgentSessionLastTurn,
  type ReplyTurn
} from '../../../shared/agent-session/lifecycle/records/agent-session-last-turn'
import type Database from '../../sqlite/sync-database'
import { runJournalTransaction } from './database/journal-database'
import { journalVisibleItem } from './journal-sql-item-reads'
import { JournalSqlScope } from './journal-sql-scope'
import { turnInitiator } from './journal-sql-turn-initiator'

// Builds before 0.1.10 counted every reply a bot chat gave, also those to other agents and to its own
// workers' reports. The journal still says who asked for each, so the first launch marks the others quiet
// where they stand: the number drops at once, and what a person was answered stays unread.

/** Best effort, like the text tails: a failure leaves the old numbers for the next launch. */
export function trySortLegacyBotReplies(db: Database.Database): void {
  try {
    const unsorted = db
      .prepare(`SELECT session_id, json_extract(record_json, '$.lastTurn') AS last_turn
        FROM agent_session_records
        WHERE json_valid(record_json)
          AND json_array_length(record_json, '$.lastTurn.replies') > 0
          AND json_extract(record_json, '$.lastTurn.repliesSorted') IS NULL`)
      .all()
    if (unsorted.length === 0) {
      return
    }
    runJournalTransaction(db, () => {
      const save = db.prepare(`UPDATE agent_session_records
        SET record_json = json_set(record_json,
          '$.lastTurn.replies', json(?2), '$.lastTurn.repliesSorted', json('true'))
        WHERE session_id = ?1`)
      for (const row of unsorted) {
        const sessionId = String(row.session_id)
        const lastTurn: unknown = JSON.parse(String(row.last_turn))
        if (isAgentSessionLastTurn(lastTurn) && lastTurn.replies) {
          save.run(sessionId, JSON.stringify(sortedReplies(db, sessionId, lastTurn.replies)))
        }
      }
    })
  } catch (error) {
    console.warn('[agent-session-journal] left older unread replies to sort later', error)
  }
}

/** A reply whose turn the journal no longer holds stays a person's: a missed answer is worse. */
function sortedReplies(
  db: Database.Database,
  sessionId: string,
  replies: readonly ReplyTurn[]
): ReplyTurn[] {
  const turns = new Map(
    db
      .prepare(`SELECT turn_id, epoch, item_id FROM journal_items
        WHERE session_id = ? AND kind = 'turn' AND turn_id IS NOT NULL ORDER BY sequence`)
      .all(sessionId)
      .map((row) => [
        String(row.turn_id),
        { epoch: String(row.epoch), itemId: String(row.item_id) }
      ])
  )
  return replies.map(({ id, at }) => {
    const turn = turns.get(id)
    const item = turn && journalVisibleItem(db, [sessionId, turn.epoch], turn.itemId)
    if (!item) {
      return { id, at }
    }
    const scope = new JournalSqlScope(db, sessionId, turn.epoch)
    const initiator = turnInitiator(
      { scope, displayed: (itemId) => journalVisibleItem(db, scope.prefix, itemId) },
      item
    )
    return initiator === 'person' ? { id, at } : { id, at, quiet: true }
  })
}
