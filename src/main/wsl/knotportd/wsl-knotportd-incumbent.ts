/** E1: open a temporary bridge for incumbent census before activation. Unproven state is unverifiable, never zero; WSL has no standing deploy tunnel. */
import { pairedRuntimeConnectionFromOffer } from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import type { PairingOffer } from '../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { KNOTPORTD_MANAGED_REMOTE_PORT } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import {
  type KnotportdTerminalCensus,
  UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import type { ServeReadiness } from '../../server/serve-readiness'
import { probeActiveKnotportdReadiness } from '../../managed-server/activation/knotportd-active-readiness'
import { knotportdBoundPort } from '../../managed-server/lifecycle/knotportd-managed-bound-port'
import { managedKnotportdInstallDir } from '../../managed-server/lifecycle/knotportd-managed-runtime-context'
import { wakeStoppedManagedKnotportd } from '../../managed-server/lifecycle/knotportd-managed-wake'
import type { KnotportdRemoteContext } from '../../managed-server/install/knotportd-remote-context'
import {
  slotProvenStopped,
  type KnotportdSlotOptions
} from '../../managed-server/activation/knotportd-recovery-slot'
import { errorMessage } from '../../../shared/errors/error-message'
import { readRemoteKnotportdBuildHash } from '../../managed-server/install/knotportd-remote-build-hash'
import {
  requestKnotportdTerminalCensus,
  type KnotportdTerminalCensusRequestOptions
} from '../../managed-server/lifecycle/knotportd-terminal-census-client'
import { updateTerminalCounts } from '../../managed-server/activation/knotportd-fenced-stop'
import { tunneledKnotportdPairingCode } from '../../managed-server/lifecycle/knotportd-tunneled-pairing'
import type { StartedPortForward } from '../../ssh/port-forwarding/ssh-port-forward-provider'
import type { KnotportdHostTransport } from '../../managed-server/install/knotportd-host-transport'
import type { WslKnotportdHostTarget } from './wsl-knotportd-host-target'
import { listenWslKnotportdStdioBridge } from './wsl-knotportd-stdio-bridge'

export type WslKnotportdIncumbent = {
  census: KnotportdTerminalCensus
  /** The incumbent's proven readiness; null when it could not be started or proven. */
  readiness: ServeReadiness | null
  /** Recount without wake and close terminal admission before activation stops the incumbent; unreadable never means zero. */
  recount: (admissionFenceId?: string) => Promise<KnotportdTerminalCensus>
  /** Reopens the admission `recount` closed, when the incumbent keeps running. */
  releaseAdmission: (admissionFenceId?: string) => Promise<void>
}

type IncumbentArgs = {
  context: KnotportdRemoteContext<WslKnotportdHostTarget>
  slot: KnotportdSlotOptions
  /** This desktop's enrolled pairing; null before its first pairing. */
  paired?: PairingOffer | null
  /** The staged candidate, whose runtime can read owner records if the incumbent's broke (#52171). */
  candidateVersion?: string
}

const UNREADABLE: WslKnotportdIncumbent = {
  census: UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS,
  readiness: null,
  recount: async () => UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS,
  releaseAdmission: async () => {}
}

/** An incumbent never woken has no daemon to ask; say which check stopped it, not that the daemon was silent. */
function unreadableBecause(because: string): WslKnotportdIncumbent {
  const census = {
    ...UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS,
    unansweredBecause: because
  }
  return { ...UNREADABLE, census, recount: async () => census }
}

function wakeBlockedReason(
  wake: Awaited<ReturnType<typeof wakeStoppedManagedKnotportd>>,
  version: string
): string | null {
  if (wake.outcome === 'unverifiable') {
    return (
      `Knotport could not tell whether knotportd ${version} is still running on the host: its PID ` +
      'check was inconclusive, or another process still runs that build.'
    )
  }
  if (wake.outcome === 'fenced') {
    return 'Another launch or update holds the activation lock on the host.'
  }
  return wake.outcome === 'recovery-refused' ? wake.reason : null
}

export type WslKnotportdIncumbentDependencies = {
  wake: typeof wakeStoppedManagedKnotportd
  probe: typeof probeActiveKnotportdReadiness
  readBuildHash: typeof readRemoteKnotportdBuildHash
  listen: (
    transport: KnotportdHostTransport,
    remotePort: number,
    target: WslKnotportdHostTarget
  ) => Promise<StartedPortForward>
  census: typeof requestKnotportdTerminalCensus
  provenStopped: typeof slotProvenStopped
}

const DEFAULT_DEPENDENCIES: WslKnotportdIncumbentDependencies = {
  wake: wakeStoppedManagedKnotportd,
  probe: probeActiveKnotportdReadiness,
  readBuildHash: readRemoteKnotportdBuildHash,
  listen: (transport, remotePort, target) =>
    listenWslKnotportdStdioBridge(transport, {
      environmentId: target.id,
      distro: target.distro,
      remotePort,
      localPort: 0,
      label: `Knotport server in WSL: ${target.label} (update check)`
    }),
  census: requestKnotportdTerminalCensus,
  provenStopped: slotProvenStopped
}

/** Wake reboot/idle-stopped incumbent, census its daemon, then close the temporary bridge before returning. */
export async function readWslKnotportdIncumbent(
  args: IncumbentArgs,
  dependencies: WslKnotportdIncumbentDependencies = DEFAULT_DEPENDENCIES
): Promise<WslKnotportdIncumbent> {
  const record = args.context.activationRecord
  const activatedAt = record.activatedAt ? Date.parse(record.activatedAt) : Number.NaN
  if (!record.active || !Number.isFinite(activatedAt) || activatedAt < 0) {
    return UNREADABLE
  }
  let readiness: ServeReadiness
  try {
    const wake = await dependencies.wake(args.slot)
    if (wake.outcome === 'started') {
      readiness = wake.readiness
    } else if (wake.outcome === 'serving') {
      const remoteInstallDir = managedKnotportdInstallDir(args.context, record.active)
      readiness = await dependencies.probe(
        { ...args.slot, remoteInstallDir },
        {
          buildHash: await dependencies.readBuildHash(args.slot, remoteInstallDir),
          fullVersion: record.active
        }
      )
    } else {
      const because = wakeBlockedReason(wake, record.active)
      return because ? unreadableBecause(because) : UNREADABLE
    }
  } catch (error) {
    return await stoppedIncumbent(args, record.active, error, dependencies)
  }
  const counts = updateTerminalCounts((options) =>
    countIncumbentTerminals(args, readiness, activatedAt, dependencies, options)
  )
  return {
    census: await counts.countFirst(),
    readiness,
    recount: counts.recountCensus,
    releaseAdmission: counts.releaseIncumbentAdmission
  }
}

/** A failed wake may leave the incumbent proven dead (#52171); then only daemons, which the candidate probes, can hold terminals. */
async function stoppedIncumbent(
  args: IncumbentArgs,
  version: string,
  error: unknown,
  dependencies: WslKnotportdIncumbentDependencies
): Promise<WslKnotportdIncumbent> {
  const remoteDir = managedKnotportdInstallDir(args.context, version)
  // A live data-root owner (e.g. knotportd_instance_lock_held) means the incumbent survived its PID record.
  const fallback = args.candidateVersion
    ? [managedKnotportdInstallDir(args.context, args.candidateVersion)]
    : []
  const provenStopped = (): Promise<boolean> =>
    dependencies.provenStopped(args.slot, remoteDir, fallback)
  try {
    if (!(await provenStopped())) {
      return UNREADABLE
    }
  } catch {
    return UNREADABLE
  }
  const census: KnotportdTerminalCensus = {
    ...UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS,
    inProcessSessions: 0,
    incumbentStopped: true,
    unansweredBecause: `knotportd ${version} is not running and could not be started: ${launchFailureSummary(error)}`
  }
  return {
    census,
    readiness: null,
    // The activation recounts under its fence; another client may have started the slot since.
    recount: async () =>
      (await provenStopped().catch(() => false)) ? census : UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS,
    releaseAdmission: async () => {}
  }
}

const LAUNCH_FAILURE_SUMMARY_MAX_CHARS = 240

/** The deferral reason reaches the UI; keep the first line, never the appended knotportd.log tail. */
export function launchFailureSummary(error: unknown): string {
  const first = errorMessage(error).split(/\r?\n/u)[0]?.trim() ?? ''
  return first.length > LAUNCH_FAILURE_SUMMARY_MAX_CHARS
    ? `${first.slice(0, LAUNCH_FAILURE_SUMMARY_MAX_CHARS - 1)}…`
    : first
}

async function countIncumbentTerminals(
  args: IncumbentArgs,
  readiness: ServeReadiness,
  activatedAt: number,
  dependencies: WslKnotportdIncumbentDependencies,
  options: KnotportdTerminalCensusRequestOptions
): Promise<KnotportdTerminalCensus> {
  let forward: StartedPortForward | null = null
  try {
    forward = await dependencies.listen(
      args.slot.conn,
      knotportdBoundPort(readiness) ?? KNOTPORTD_MANAGED_REMOTE_PORT,
      args.context.target
    )
    // Use enrolled grants; startup offers would enroll a fresh device on every census.
    const offer = parsePairingCode(
      tunneledKnotportdPairingCode(readiness, forward.entry.localPort, args.paired)
    )
    if (!offer) {
      return UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS
    }
    return await dependencies.census(
      pairedRuntimeConnectionFromOffer(offer),
      activatedAt,
      undefined,
      options
    )
  } catch {
    return UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS
  } finally {
    await forward?.close().catch(() => {})
  }
}
