// One short mail from Knotport to an agent about Project consensus.
import { COLLAB_MAIL_SENDER } from '../../shared/collab/collab-mail-sender'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'

export type CollabNotice = { subject: string; body: string }

export function sendCollabNotice(
  runtime: {
    getOrchestrationDb: () => OrchestrationDb
    notifyMessageArrived: (to: string, type: 'status') => unknown
  },
  address: string,
  notice: CollabNotice
): void {
  runtime.getOrchestrationDb().insertMessage({
    from: COLLAB_MAIL_SENDER,
    to: address,
    type: 'status',
    ...notice,
    knotportAuthored: 'consensus-notice'
  })
  runtime.notifyMessageArrived(address, 'status')
}
