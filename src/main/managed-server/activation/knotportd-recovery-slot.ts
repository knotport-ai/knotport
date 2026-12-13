/** Only positive host evidence proves slot exit. Unanswered probes stay unverifiable and never authorize starting a second slot. */
import type { ServeReadiness } from '../../server/serve-readiness'
import type { KnotportdActivationExpectation } from './knotportd-activation-gate'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import { KNOTPORTD_INSTALL_MODEL } from '../install/remote-install-model'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import { readRemoteKnotportdBuildHash } from '../install/knotportd-remote-build-hash'
import {
  launchKnotportdSlotAndAwaitReadiness,
  KnotportdActiveReadinessError,
  KnotportdLaunchReadinessError,
  probeActiveKnotportdReadiness
} from './knotportd-active-readiness'
import {
  knotportdLivenessProbeCommand,
  knotportdLivenessProvenExited,
  parseKnotportdLiveness,
  type KnotportdLiveness
} from '../install/knotportd-remote-launch'
import {
  parseKnotportdStopOutcome,
  stopKnotportdCommand,
  type KnotportdStopOutcome
} from '../install/knotportd-remote-process-control'
import {
  execKnotportdRemote,
  type KnotportdRemoteExecTarget
} from '../install/knotportd-remote-runtime-control'
import { knotportdActivationTransactionRoot } from './knotportd-activation-transaction'
import { heldDataRootPidFromKnotportdLog } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-startup-failure'
import {
  initialKnotportdActivationAdmissionCommand,
  parseInitialKnotportdActivationAdmission,
  type KnotportdInitialActivationAdmission
} from './knotportd-initial-activation-admission'

export const KNOTPORTD_SLOT_STOP_WAIT_SECONDS = 20

export type KnotportdSlotOptions = KnotportdRemoteExecTarget & {
  remoteHome: string
  /** Host Node for legacy slots only; a slot's own runtime marker wins. */
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  readinessTimeoutMs?: number
  sleep?: (ms: number) => Promise<void>
}

export type KnotportdSlotIdentity = { version: string; remoteDir: string; buildHash: string }

function expectation(identity: KnotportdSlotIdentity): KnotportdActivationExpectation {
  return { buildHash: identity.buildHash, fullVersion: identity.version }
}

export function knotportdSlotDir(options: KnotportdSlotOptions, version: string): string {
  return computeRemoteInstallDir(KNOTPORTD_INSTALL_MODEL, options.remoteHome, version)
}

/** Hash installed bytes so readiness must prove the same build. */
export async function resolveKnotportdSlotIdentity(
  options: KnotportdSlotOptions,
  version: string
): Promise<KnotportdSlotIdentity> {
  const remoteDir = knotportdSlotDir(options, version)
  return { version, remoteDir, buildHash: await readRemoteKnotportdBuildHash(options, remoteDir) }
}

export function launchKnotportdSlot(
  options: KnotportdSlotOptions,
  identity: KnotportdSlotIdentity
): Promise<ServeReadiness> {
  return launchKnotportdSlotAndAwaitReadiness(
    options,
    {
      remoteInstallDir: identity.remoteDir,
      nodePath: options.nodePath,
      fullVersion: identity.version,
      userDataDir: options.userDataDir,
      bindHost: options.bindHost,
      port: options.port,
      // Every SSH launch is client-managed, so every one may idle out and be woken on connect.
      activationRoot: knotportdActivationTransactionRoot(options.host, options.remoteHome)
    },
    expectation(identity)
  )
}

/** Proves the slot serves, starting it only on proven exit. */
export async function ensureKnotportdSlotServing(
  options: KnotportdSlotOptions,
  identity: KnotportdSlotIdentity
): Promise<ServeReadiness> {
  const liveness = parseKnotportdLiveness(
    await execKnotportdRemote(
      options,
      knotportdLivenessProbeCommand(options.host, identity.remoteDir)
    )
  )
  if (liveness === 'LIVE') {
    return probeActiveKnotportdReadiness(
      { ...options, remoteInstallDir: identity.remoteDir },
      expectation(identity)
    )
  }
  if (!knotportdLivenessProvenExited(liveness)) {
    throw new KnotportdActiveReadinessError(
      'unverifiable',
      `knotportd ${identity.version} process state is unverifiable.`
    )
  }
  try {
    return await launchKnotportdSlot(options, identity)
  } catch (error) {
    throw await withHeldDataRootCode(options, identity, error)
  }
}

/** knotportd refused the data root to a live owner that still holds it, so retrying cannot succeed. Usually one this app didn't start; an orphan of ours is stopped the same way. */
async function withHeldDataRootCode(
  options: KnotportdSlotOptions,
  identity: KnotportdSlotIdentity,
  error: unknown
): Promise<unknown> {
  if (!(error instanceof KnotportdLaunchReadinessError)) {
    return error
  }
  const pid = heldDataRootPidFromKnotportdLog(error.message)
  if (!pid) {
    return error
  }
  try {
    // knotportd.log is append-only, so the refusal may predate this launch; the owner it named must still be live.
    const admission = await dataRootOwnerAdmission(options, identity.remoteDir)
    if (admission.decision !== 'defer' || admission.livePid !== pid) {
      return error
    }
    return new KnotportdLaunchReadinessError(error.verdict, error.message, admission.code)
  } catch {
    return error
  }
}

/** `justLaunched` only for a slot this run started; otherwise the readiness PID must agree. */
export async function stopKnotportdSlot(
  options: KnotportdSlotOptions,
  remoteDir: string,
  justLaunched: boolean
): Promise<KnotportdStopOutcome> {
  return parseKnotportdStopOutcome(
    await execKnotportdRemote(
      options,
      stopKnotportdCommand(
        options.host,
        remoteDir,
        justLaunched
          ? { waitSeconds: KNOTPORTD_SLOT_STOP_WAIT_SECONDS, justLaunched: true }
          : { waitSeconds: KNOTPORTD_SLOT_STOP_WAIT_SECONDS, nodePath: options.nodePath }
      )
    )
  )
}

type KnotportdSlotQuiescence = 'exited' | 'other-slot-serving'

/** Prove candidate exit before replacing state and rule out another running slot, unless it already serves. Missing PID files prove nothing: SSH may drop after nohup but before $! is recorded, so inspect data-root ownership. */
export async function quiesceInterruptedKnotportdSlot(
  options: KnotportdSlotOptions,
  /** `null` when nothing was launched, so only `otherSlot` needs ruling out. */
  version: string | null,
  otherSlot: KnotportdSlotIdentity | null
): Promise<KnotportdSlotQuiescence> {
  const remoteDir = version === null ? null : knotportdSlotDir(options, version)
  const stopped =
    remoteDir === null ? 'already-exited' : await stopKnotportdSlot(options, remoteDir, false)
  let exited = stopped === 'stopped' || stopped === 'already-exited'
  if ((stopped === 'unknown' || stopped === 'unconfirmed') && remoteDir !== null) {
    // No verified answer, e.g. the slot died before readiness; liveness decides.
    exited = knotportdLivenessProvenExited(await slotLiveness(options, remoteDir))
  }
  if (otherSlot) {
    const other = await slotLiveness(options, otherSlot.remoteDir)
    if (other === 'LIVE' && (exited || stopped === 'no-pid')) {
      // The serving slot holds the instance lock, so a PID-less launch cannot own the state.
      await probeActiveKnotportdReadiness(
        { ...options, remoteInstallDir: otherSlot.remoteDir },
        expectation(otherSlot)
      )
      return 'other-slot-serving'
    }
    if (!knotportdLivenessProvenExited(other)) {
      throw new KnotportdActiveReadinessError(
        'unverifiable',
        `knotportd ${version ?? 'candidate'} (${stopped}) and ${otherSlot.version} (${other}) cannot both be ` +
          'ruled out as owners of the shared state; it was not replaced.'
      )
    }
  }
  if (!exited && stopped === 'no-pid' && remoteDir !== null) {
    exited = (await dataRootOwnerAdmission(options, remoteDir)).decision === 'proceed'
  }
  if (!exited) {
    throw new KnotportdActiveReadinessError(
      'unverifiable',
      `knotportd ${version ?? 'candidate'} could not be confirmed stopped (${stopped}); replacing its state would be unsafe.`
    )
  }
  return 'exited'
}

export async function dataRootOwnerAdmission(
  options: KnotportdSlotOptions,
  remoteDir: string
): Promise<KnotportdInitialActivationAdmission> {
  return parseInitialKnotportdActivationAdmission(
    await execKnotportdRemote(
      options,
      initialKnotportdActivationAdmissionCommand(
        options.host,
        options.userDataDir,
        remoteDir,
        options.nodePath
      )
    )
  )
}

/** A dead `.knotportd-pid` can name an older launcher's shell; the data-root owner records must be clear too. */
export async function slotProvenStopped(
  options: KnotportdSlotOptions,
  remoteDir: string,
  /** Slots whose runtime may read the owner records when this slot's own runtime is what broke. */
  fallbackRuntimeDirs: readonly string[] = []
): Promise<boolean> {
  if (!knotportdLivenessProvenExited(await slotLiveness(options, remoteDir))) {
    return false
  }
  for (const dir of [remoteDir, ...fallbackRuntimeDirs]) {
    const output = await execKnotportdRemote(
      options,
      initialKnotportdActivationAdmissionCommand(
        options.host,
        options.userDataDir,
        dir,
        options.nodePath
      )
    ).catch((error: unknown) => {
      // A runtime that exits non-zero answered nothing; a dropped SSH command proves nothing either way.
      if (isUnconfirmedSshCommandTermination(error)) {
        throw error
      }
      return ''
    })
    // Any runtime reads the same owner records; only a silent one (it could not start) tries the next.
    if (/^(CLEAR|LIVE |UNVERIFIABLE )/mu.test(output)) {
      return parseInitialKnotportdActivationAdmission(output).decision === 'proceed'
    }
  }
  return false
}

export async function slotLiveness(
  options: KnotportdSlotOptions,
  remoteDir: string
): Promise<KnotportdLiveness> {
  return parseKnotportdLiveness(
    await execKnotportdRemote(options, knotportdLivenessProbeCommand(options.host, remoteDir))
  )
}
