// Which kept approvals have nothing left to answer: a write, which this computer keeps, or someone's
// access, which the cloud does. What a bot asked or proposed is read in its own stores' worker instead
// (open-questions.ts).
import { botAccessRequestIdOfNotice } from '../../shared/bots/bot-access-request'
import { writeApprovalOfNotice } from '../../shared/context-adapters/write-approval-notice'
import { getContextAdapterRuntime } from '../context-adapters/context-adapter-runtime'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { AlertRef } from './attention-alert'

type Runtime = Pick<KnotportRuntimeService, 'botAccessWatch'>

/** The cloud may be slow or out of reach. What it said last counts then. */
const CLOUD_LIMIT_MS = 5000

function stillWaits(runtime: Runtime, id: string): boolean {
  const approval = writeApprovalOfNotice(id)
  if (approval !== null) {
    return getContextAdapterRuntime().indexDb.getApprovalRequest(approval)?.status === 'pending'
  }
  const access = botAccessRequestIdOfNotice(id)
  return access === null || (runtime.botAccessWatch?.waits(access) ?? true)
}

/** Those of these that were answered, as far as this computer knows at this moment. */
export function answeredAlerts<T extends AlertRef>(runtime: Runtime, alerts: readonly T[]): T[] {
  return alerts.filter(({ id }) => {
    try {
      return !stillWaits(runtime, id)
    } catch {
      console.warn('[attention] could not tell whether a kept alert was answered')
      return false
    }
  })
}

/** Lets go of what waits to tell of an access request that this is true for. */
export function settleAccessAlerts(
  runtime: Pick<KnotportRuntimeService, 'attention'>,
  isSettled: (requestId: string) => boolean
): void {
  runtime.attention?.settle(({ id }) => {
    const access = botAccessRequestIdOfNotice(id)
    return access !== null && isSettled(access)
  })
}

/** Asks the cloud whose access requests are still open, when one of these is about to be told. */
export async function refreshAnswers(runtime: Runtime, alerts: readonly AlertRef[]): Promise<void> {
  const watch = runtime.botAccessWatch
  if (!watch || !alerts.some(({ id }) => botAccessRequestIdOfNotice(id) !== null)) {
    return
  }
  let limit: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((resolve) => {
    limit = setTimeout(() => resolve('late'), CLOUD_LIMIT_MS)
  })
  const said = await Promise.race([watch.check(), late])
  clearTimeout(limit)
  if (said === 'late') {
    console.warn('[attention] the cloud took too long to say who still asks for access')
  } else if (!said) {
    console.warn('[attention] the cloud could not say who still asks for access')
  }
}
