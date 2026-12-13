import type { KnotportRuntimeService } from '../../../knotport-runtime'
import type { OrchestrationDb } from '../../db/orchestration-db'
import type { OrchestrationEnvironmentTransport } from '../environment-transport'
import { listPairedServerPromptBotIds } from '../../db/federation/paired-server-asks-store'
import { notifyPairedServerCardsChanged } from './paired-server-card-notices'
import {
  removedServerRoutes,
  owesAnnouncement,
  pairedServerAsksFor,
  type PairedServerAsks
} from './paired-server-asks-pull'
import { admitPairedServerAsks } from './paired-server-ask-admission'
import { listensForPairedServerAsks } from './paired-server-ask-listening'

export async function pairedEnvironments(
  transport: OrchestrationEnvironmentTransport | null
): Promise<ReadonlySet<string> | null> {
  const listed = await transport?.list?.().catch(() => undefined)
  return listed ? new Set(listed.map((entry) => entry.environmentId)) : null
}

/** Rows of this server kept under a pairing that is gone are settled as that removal, by the one
 *  owner every removal ends in. Loaded lazily: the removal module reads this loop's state. */
export async function retireRemovedServerRoutes(
  runtime: KnotportRuntimeService,
  db: OrchestrationDb,
  asks: PairedServerAsks,
  paired: ReadonlySet<string>
): Promise<void> {
  const removed = removedServerRoutes(db, asks, paired)
  if (removed.length === 0) {
    return
  }
  const { settleRemovedPairedServerAsks } = await import('./paired-server-ask-removal')
  for (const environmentId of removed) {
    settleRemovedPairedServerAsks(runtime, environmentId)
  }
}

/** Starts a server's pull loop: `forceOnce` pulls once even with nothing to do, to announce. */
export type EnsurePairedServerLoop = (
  environmentId: string,
  options: { forceOnce: boolean }
) => void

/** At startup, and when a pairing is verified: a capable server this computer hasn't announced
 *  itself to under its current pairing gets one pull, so the server can end the pairing it replaced,
 *  and each capable server is listened to while an agent here can take an ask. */
export async function announcePairedServers(
  runtime: KnotportRuntimeService,
  transport: OrchestrationEnvironmentTransport | null,
  ensureLoop: EnsurePairedServerLoop,
  only?: string
): Promise<void> {
  const paired = await pairedEnvironments(transport)
  const db = runtime.getOrchestrationDb()
  for (const environmentId of only ? [only] : [...(paired ?? [])]) {
    // A server that just turned verified may have restarted on a new version: read it again.
    const asks = await pairedServerAsksFor(runtime, db, environmentId, { fresh: !!only }).catch(
      () => null
    )
    if (!asks) {
      continue
    }
    if (paired) {
      await retireRemovedServerRoutes(runtime, db, asks, paired)
    }
    const forceOnce = owesAnnouncement(db, asks)
    if (forceOnce || listensForPairedServerAsks(runtime)) {
      ensureLoop(environmentId, { forceOnce })
    }
  }
}

/** Announces at once, and again for each pairing that is verified later, until unsubscribed. */
export function watchPairedServers(
  runtime: KnotportRuntimeService,
  transport: OrchestrationEnvironmentTransport,
  ensureLoop: EnsurePairedServerLoop
): () => void {
  // Approved before a restart: admitted now, not at the server's next answer.
  void admitPairedServerAsks(runtime)
  // A prompt kept across a restart: rows read before the database opened say so now.
  if (listPairedServerPromptBotIds(runtime.getOrchestrationDb()).length > 0) {
    notifyPairedServerCardsChanged(runtime)
  }
  void announcePairedServers(runtime, transport, ensureLoop)
  const unverified = transport.onEnvironmentVerified?.(
    (environmentId) => void announcePairedServers(runtime, transport, ensureLoop, environmentId)
  )
  // A listening loop stops when its server has no ready connection; it starts again once one is.
  const unready = transport.onEnvironmentReady?.(
    (environmentId) => void listenOnReady(runtime, ensureLoop, environmentId)
  )
  return () => {
    unverified?.()
    unready?.()
  }
}

export async function listenOnReady(
  runtime: KnotportRuntimeService,
  ensureLoop: EnsurePairedServerLoop,
  environmentId: string
): Promise<void> {
  if (!listensForPairedServerAsks(runtime)) {
    return
  }
  // The server's answer as already read: only a server that can send asks is listened to.
  const asks = await pairedServerAsksFor(
    runtime,
    runtime.getOrchestrationDb(),
    environmentId
  ).catch(() => null)
  if (asks) {
    ensureLoop(environmentId, { forceOnce: false })
  }
}
