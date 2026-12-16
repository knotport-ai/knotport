import type Database from '../../sqlite/sync-database'
import type { AgentJournalSubmission } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'
import { readJournalStoredItem } from './journal-stored-output-rows'

/** Read in the acceptance transaction. A streaming item can grow without moving its sequence. */
export function recordBotJoin(
  db: Database.Database,
  prefix: readonly [string, string],
  send: AgentJournalSubmission,
  sequence: number
) {
  if (
    send.botJoin ||
    !send.ownerBotId ||
    send.dispatchState !== 'accepted' ||
    !send.steerIntoTurnItemId ||
    send.answeredInTurn?.via !== 'steer' ||
    send.answeredInTurn.turnItemId !== send.steerIntoTurnItemId ||
    !isBotGroupMemberSession(prefix[0])
  ) {
    return
  }
  const text: Record<string, number[]> = {}
  for (const row of db
    .prepare(`SELECT payload_json FROM journal_items
    WHERE session_id=? AND epoch=? AND turn_item_id=? AND hidden=0 AND message_role='assistant'`)
    .all(...prefix, send.steerIntoTurnItemId)) {
    const item = readJournalStoredItem(db, prefix, row.payload_json)
    if (item.body.kind === 'message') {
      text[item.itemId] = item.body.blocks.map((block) =>
        block.type === 'text' ? block.text.length : 0
      )
    }
  }
  send.botJoin = { sequence, text }
}
