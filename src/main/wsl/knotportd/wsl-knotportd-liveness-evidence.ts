import type { WslRunningDistrosRead } from '../discovery/wsl-background-distro-gate'
import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslGuestIdentity } from '../execution/wsl-guest-process-identity'
import type { Trigger, WslKnotportdLivenessDependencies } from './wsl-knotportd-liveness-state'
import { nextWslLivenessProbe, type WslLivenessEvidence } from './wsl-knotportd-liveness-verdict'
import type { WslKnotportdWatch } from './wsl-knotportd-watch'

/** How long a failed exit waits before trusting a list that still shows its distro running. */
export const EXIT_SETTLE_MS = 500

export function failedExit(trigger: Trigger): boolean {
  return trigger !== 'heartbeat' && trigger.source !== 'verify' && trigger.code !== 0
}

export function confirmsRunning(running: WslRunningDistrosRead, key: string): boolean {
  return (
    running.status === 'confirmed' &&
    running.distros.some((candidate) => wslDistroHolderKey(candidate) === key)
  )
}

/** What a trigger starts from: the fresh running list, as it reads for this distro. */
export function triggerEvidence(
  trigger: Trigger,
  running: WslRunningDistrosRead,
  entry: { key: string; expected: WslLivenessEvidence['expected'] }
): WslLivenessEvidence {
  return {
    trigger: trigger === 'heartbeat' ? { source: 'verify' } : trigger,
    running:
      running.status === 'confirmed'
        ? { status: 'confirmed', running: confirmsRunning(running, entry.key) }
        : { status: 'unavailable' },
    expected: entry.expected
  }
}

/** Asks only what the classifier still needs, in order: identity, then knotportd's port. */
export async function gatherWslLivenessEvidence(
  evidence: WslLivenessEvidence,
  probes: {
    readIdentity: () => Promise<WslGuestIdentity | null>
    probePort: () => Promise<WslKnotportdWatch['signal']>
  }
): Promise<WslLivenessEvidence> {
  for (let probe = nextWslLivenessProbe(evidence); probe; probe = nextWslLivenessProbe(evidence)) {
    if (probe === 'identity') {
      evidence.identity = await probes.readIdentity()
    } else {
      evidence.knotportdPort = await probes.probePort()
    }
  }
  return evidence
}

/** Visible work relaunches an exited knotportd, unless it said it stopped idle: then it stays down
 *  until the user needs it, or the open desktop would undo every idle stop (#46567). */
export async function revives(
  deps: Pick<WslKnotportdLivenessDependencies, 'wasIdleStopped' | 'hasUserVisibleWork'>,
  distro: string
): Promise<boolean> {
  return !deps.wasIdleStopped?.(distro) && (await deps.hasUserVisibleWork(distro))
}
