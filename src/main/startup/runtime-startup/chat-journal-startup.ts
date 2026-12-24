import { app } from 'electron'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { agentSessionRecordStoreHostServing } from '../../runtime/agent-session/records/agent-session-record-store-serving'
import { isHostShuttingDown } from '../quit/host-shutdown-state'
import { mainProcessState as state } from '../main-process-state'
import { provideManagedAgentDetection } from '../../runtime/rpc/methods/host-management/managed-copy-detection'
import {
  admitKnotportdProviderRelaySpawn,
  bindKnotportdStopTerminalAdmission
} from '../../knotportd/host-lifecycle/managed-stop/knotportd-stop-terminal-admission'
import { installHostDaemonProviderRelayRoute } from '../../provider-relay/host-daemon-provider-relay-route'

// Background chat-journal maintenance waits for this Electron host's serving milestone.
const serving = Promise.withResolvers<void>()
// Desktop's automatic journal work also waits for the first-window fence; serve has none.
let windowFence: Promise<unknown> = Promise.resolve()

/** Serve boots the saved-chat writer now; desktop waits for the first-window fence, so window creation keeps the disk. */
export function beginChatJournalStartup(
  runtime: Pick<
    KnotportRuntimeService,
    'beginStructuredAgentSessionStartupOpen' | 'terminalUpdateAdmission'
  >,
  serveMode: boolean
): void {
  // Detection counts Knotport's copies from launch, before the release reclaim in chatJournalHostServing.
  provideManagedAgentDetection()
  if (serveMode) {
    bindKnotportdStopTerminalAdmission(runtime.terminalUpdateAdmission)
    // Before the journal opens: kept chats are judged against the daemon from their first read.
    installHostDaemonProviderRelayRoute({
      daemonReady: () => state.localPtyProviderStartupReady,
      appVersion: app.getVersion(),
      settings: () => state.store?.getSettings(),
      bots: () => state.store?.getBots() ?? null,
      admitSpawn: admitKnotportdProviderRelaySpawn
    })
    runtime.beginStructuredAgentSessionStartupOpen(serving.promise)
    return
  }
  windowFence = state.firstWindowStartupServicesReady
  void windowFence.then(
    () => {
      // A fence that settles after quit or failed startup committed must not open past teardown.
      if (!isHostShuttingDown()) {
        runtime.beginStructuredAgentSessionStartupOpen(serving.promise)
      }
    },
    () => {}
  )
}

/** Serving milestone: maintenance, CI-line watches and runtime release reclaim start after the bounded first-window fence, never the renderer. */
export function chatJournalHostServing(): void {
  serving.resolve()
  void windowFence
    .catch(() => {})
    .then(async () => {
      const runtime = state.core.runtime
      if (!runtime || isHostShuttingDown()) {
        return
      }
      agentSessionRecordStoreHostServing(runtime)
      void import('../../runtime/gateway/host-badge-count')
        .then(({ startHostBadgeReports }) => startHostBadgeReports(runtime))
        .catch(() => console.warn('[gateway] Badge reports could not start'))
      const { reclaimManagedRuntimeReleasesAtLaunch, startManagedRuntimeAutoUpdates } =
        await import('../../runtime/rpc/methods/host-management/managed-runtime-install')
      if (isHostShuttingDown()) {
        return
      }
      reclaimManagedRuntimeReleasesAtLaunch(runtime)
      startManagedRuntimeAutoUpdates()
    })
}
