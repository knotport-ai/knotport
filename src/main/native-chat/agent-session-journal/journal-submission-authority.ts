import type Database from '../../sqlite/sync-database'
import type { JournalWriterOperation } from './journal-writer-command'
import { AgentSessionJournalError, assertJournalFence } from './writing/journal-write-guards'
import type {
  JournalDomainSubmissionFacts,
  JournalDomainSubmissionTarget
} from './journal-domain-submission-records'

export function assertSubmissionAuthority(
  db: Database.Database,
  target: JournalDomainSubmissionTarget,
  operation: Extract<JournalWriterOperation, { kind: 'submission' }>,
  facts: JournalDomainSubmissionFacts
) {
  if (!db.isTransaction) {
    throw new Error('journal submission requires its writer transaction')
  }
  if (facts.identity.sessionId !== target.sessionId) {
    throw new Error('journal submission identity does not match its target')
  }
  const prefix = [target.sessionId, target.epoch] as const
  const head = db
    .prepare(`SELECT last_sequence,highest_fence FROM journal_chat_state
    WHERE session_id=? AND epoch=?`)
    .get(...prefix)
  if (!head) {
    throw new Error('journal submission targets a retired chat epoch')
  }
  const { input } = operation
  assertJournalFence(input.fence, Number(head.highest_fence))
  if (
    db
      .prepare(`SELECT 1 FROM journal_submission_attempts
    WHERE session_id=? AND epoch=? AND message_id=? AND current=1`)
      .get(...prefix, input.clientMessageId)
  ) {
    throw new AgentSessionJournalError(
      'journal_submission_exists',
      `a submission ${input.clientMessageId} is already recorded`
    )
  }

  return { prefix, head }
}
