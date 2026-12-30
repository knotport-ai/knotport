import { closeHostBadges } from '../../runtime/gateway/host-badge-reporter'
import type { Store } from '../../persistence/loading-store/store'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { startWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-startup'
import { getWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-registry'
import {
  knotportdAutomationsKeepHostBusy,
  startKnotportdAutomations
} from './knotportd-automations'
import type { KnotportdUsageClients } from './knotportd-usage-service'
import { startRuntimeCloudEvents, stopRuntimeMcpEvents } from '../../mcp-events/mcp-events-runtime'

/** The host's own background jobs: automation schedules and workspace cleanup rules. */
export function startKnotportdSchedulers(
  runtime: KnotportRuntimeService,
  store: Store,
  usage: KnotportdUsageClients,
  registerCleanup: (cleanup: () => void | Promise<void>) => void
): void {
  startKnotportdAutomations(runtime, store, usage, registerCleanup)
  // knotportd applies no persisted proxy, so there is none to wait for.
  startRuntimeCloudEvents(runtime, { whenNetworkReady: Promise.resolve() })
  registerCleanup(() => stopRuntimeMcpEvents(runtime))
  const cleanupRunner = startWorkspaceCleanupRunner(runtime, store)
  registerCleanup(() => cleanupRunner?.stop())
  void import('../../runtime/gateway/host-badge-count')
    .then(({ startHostBadgeReports }) => startHostBadgeReports(runtime))
    .catch(() => console.warn('[gateway] Badge reports could not start'))
  registerCleanup(closeHostBadges)
}

/** A cleanup run mid-removal must finish before idle exit, like a pending automation run. */
export function knotportdSchedulersKeepHostBusy(
  runtime: KnotportRuntimeService,
  store: Store
): boolean {
  return (
    knotportdAutomationsKeepHostBusy(store) ||
    getWorkspaceCleanupRunner(runtime)?.isRunning() === true
  )
}
