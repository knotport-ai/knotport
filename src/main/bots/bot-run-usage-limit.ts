// The usage limit that ended a background run, as its own chat recorded it.
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { LookUsageLimit } from './bot-background-run-history'
import { requireStructuredHost } from './bot-structured-host'

export async function runUsageLimitOf(
  runtime: KnotportRuntimeService,
  sessionId: string
): Promise<LookUsageLimit | null> {
  const host = await requireStructuredHost(runtime)
  const cut = await (await host.journalReads(sessionId)).usageLimitCut()
  if (!cut) {
    return null
  }
  // The saved account the cut's launch ran on, when its record still names that launch.
  const launched = host.deps.store.getRecord(sessionId)?.launchedAccount
  const accountId = launched?.fence === cut.fence ? launched?.accountId : undefined
  return {
    ...(cut.resetsAt === undefined ? {} : { resetsAt: cut.resetsAt }),
    ...(accountId ? { accountId } : {})
  }
}
