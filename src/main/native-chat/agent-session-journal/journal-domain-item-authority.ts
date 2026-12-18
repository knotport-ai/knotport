import type Database from '../../sqlite/sync-database'
import { assertJournalFence } from './writing/journal-write-guards'

/** Runs only on the owning writer connection, inside its command SAVEPOINT. */
export function assertJournalDomainItemAuthority(
  db: Database.Database,
  target: { sessionId: string; epoch: string },
  fence: number
) {
  if (!db.isTransaction) {
    throw new Error('journal message requires its writer transaction')
  }
  const head = db
    .prepare(`SELECT last_sequence, highest_fence, context_boundary FROM journal_chat_state
    WHERE session_id=? AND epoch=?`)
    .get(target.sessionId, target.epoch)
  if (!head) {
    throw new Error('journal message targets a retired chat epoch')
  }
  assertJournalFence(fence, Number(head.highest_fence))
  return head
}
