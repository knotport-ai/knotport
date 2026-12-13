import type { KnotportdManagedStopRequest } from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import { persistKnotportdDaemonRetirementRecord } from './knotportd-completed-stop-receipt'
import type { KnotportdDaemonRetirement } from '../../daemon/knotportd-daemon-retirement'
import { stopKnotportdAutomationScheduler } from '../../host-runtime/knotportd-automations'
import { holdKnotportdTerminalAdmissionUntilExit } from './knotportd-stop-terminal-admission'
import { markHostShuttingDown } from '../../../startup/quit/host-shutdown-state'

// Keep daemon imports lazy so entry loading cannot initialize native code.
async function retireLazily(signal?: AbortSignal): Promise<KnotportdDaemonRetirement> {
  const { retireKnotportdDaemonIfIdle } = await import('../../daemon/knotportd-daemon-retirement')
  return retireKnotportdDaemonIfIdle(signal ? { signal } : {})
}

/** Record managed-stop outcomes without vetoing the stop. */
export async function prepareKnotportdManagedStop(
  request: KnotportdManagedStopRequest,
  retire: (signal?: AbortSignal) => Promise<KnotportdDaemonRetirement> = retireLazily,
  stopAutomations: () => void = stopKnotportdAutomationScheduler,
  holdTerminalAdmission: () => void = holdKnotportdTerminalAdmissionUntilExit,
  signal?: AbortSignal
): Promise<void> {
  // Shutting down from here, before the drain, so nothing gated on it starts during retirement.
  markHostShuttingDown()
  // Fence spawns before potentially slow daemon retirement.
  holdTerminalAdmission()
  // Stop dispatch before census so new runs cannot race shutdown.
  stopAutomations()
  if (!request.retireIdleDaemon || signal?.aborted) {
    return
  }
  const outcome = await retire(signal).catch((error: unknown): KnotportdDaemonRetirement => ({
    retirement: 'unverifiable',
    liveSessions: null,
    reason: `Retirement failed: ${error instanceof Error ? error.message : String(error)}`
  }))
  // Late completion after the bounded prepare budget elapsed must not write stale receipts.
  if (signal?.aborted) {
    return
  }
  try {
    persistKnotportdDaemonRetirementRecord(request, outcome)
  } catch (error) {
    // Missing retirement records remain unverifiable to the completion reader.
    console.error('[knotportd] could not record daemon retirement:', error)
  }
}
