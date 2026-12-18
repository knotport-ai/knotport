import type Database from '../../sqlite/sync-database'
import type { JournalSqlScope } from './journal-sql-scope'
import { journalDomainSubmission } from './journal-domain-status-inputs'
import { journalDomainLinkedInputs } from './journal-domain-input-populations'
import { journalDomainQueueRow } from './journal-domain-queue-rows'
import type { JournalSendAdmissionResult } from './journal-send-admission'

export function priorQueueAdmission(
  db: Database.Database,
  scope: JournalSqlScope,
  id: string
): JournalSendAdmissionResult | null {
  const draft = journalDomainQueueRow(db, scope, id)?.card
  const consumed =
    draft?.state === 'dispatched' && draft.consumedAs !== null
      ? journalDomainSubmission(scope, draft.consumedAs)
      : undefined
  let handoff
  if (!draft) {
    for (const send of journalDomainLinkedInputs(scope, id)) {
      if (
        send.queuedMessageId === id &&
        (send.submittedSequence ?? 0) >= (handoff?.submittedSequence ?? 0)
      ) {
        handoff = send
      }
    }
  }
  if (draft || handoff) {
    return {
      kind: 'admitted',
      value:
        consumed || (!draft && handoff?.dispatchState !== 'rejected')
          ? { clientMessageId: id, submission: { ...(consumed ?? handoff!) } }
          : {
              clientMessageId: id,
              queued: draft
                ? { messageId: id, position: draft.position, state: draft.state }
                : { messageId: id, position: 0, state: 'withdrawn' }
            }
    }
  }

  return null
}
