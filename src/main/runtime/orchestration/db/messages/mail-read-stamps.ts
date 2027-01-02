import { recordOtherMailRead } from '../bot-requests/owner-report-other-mail'
import { stampOwnerWorkerReportsRead } from '../bot-requests/owner-worker-reports'
import type { OrchestrationDb } from '../orchestration-db'
import { stampQuestionTakes, type MailTaker } from './mail-taker'

export type { MailTaker } from './mail-taker'

/** What else a read of these messages settles, in the same write: who took a question among them, and
 *  when a bot came to know a worker's report, or anything else beside one. */
export function stampMailReads(
  db: OrchestrationDb,
  ids: readonly string[],
  taker: MailTaker
): void {
  stampQuestionTakes(db, ids, taker)
  // Mail that was dropped, or read by Knotport itself, reached no agent.
  if (taker.kind !== 'dropped' && taker.kind !== 'knotport') {
    stampOwnerWorkerReportsRead(db, ids)
  }
  if (taker.kind === 'session') {
    recordOtherMailRead(db, ids, taker.sessionId)
  }
}
