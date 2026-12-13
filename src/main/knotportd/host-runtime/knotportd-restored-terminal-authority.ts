import { KNOTPORT_LAYOUT_OWNER_IS_MAIN } from '../../../shared/workspace-layout/layout-owner-switch'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { KnotportdFeatureReadiness } from '../../runtime/rpc/startup/knotportd-readiness'
import { placeUnshownLiveTerminalsBestEffort } from '../../runtime/terminal/adoption/unshown-live-terminal-placement'
import type { createKnotportdStartupTiming } from '../diagnostics/knotportd-startup-timing'

/** Restored orchestration authority, the legacy terminal reconcile and unshown placement, in order. */
export async function restoreKnotportdTerminalAuthority(
  runtime: KnotportRuntimeService,
  timed: ReturnType<typeof createKnotportdStartupTiming>['time'],
  readiness: KnotportdFeatureReadiness
): Promise<void> {
  await timed('orchestration', () => runtime.refreshRestoredOrchestrationAuthority())
  readiness.open('orchestration')
  // Terminal inventory stays on the critical path: no latch, every client needs it at connect.
  await timed('reconcile-terminals', () => runtime.reconcileLegacyWorkerTerminals())
  // Off the critical path: it waits for chat continuations and reports what they left.
  void runtime.reportWorkerStopsAcrossRestartOnce()
  if (KNOTPORT_LAYOUT_OWNER_IS_MAIN) {
    await placeUnshownLiveTerminalsBestEffort(runtime)
  }
  readiness.open('unshownPlacement')
}
