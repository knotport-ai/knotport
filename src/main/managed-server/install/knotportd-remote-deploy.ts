/** Activate under a durable host fence/journal only after candidate readiness. Recover the incumbent only with safe profile state; retain changed state/snapshot for explicit recovery. */
import { logKnotportdActivationOutcome } from '../activation/knotportd-activation-outcome-log'
import { join } from 'node:path'
import type { KnotportdHostTransport } from './knotportd-host-transport'
import type { KnotportdUpdateForce } from '../activation/knotportd-update-plan'
import { KNOTPORTD_INSTALL_MODEL } from './remote-install-model'
import { computeRemoteInstallDir, readLocalFullVersion } from './remote-versioned-install'
import { readKnotportdActivationRecord } from '../activation/knotportd-activation-record-store'
import type { KnotportdActivationRecord } from '../activation/knotportd-activation-record'
import type { KnotportdActivationVerdict } from '../activation/knotportd-activation-gate'
import type { KnotportdTerminalCensus } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { installKnotportdBundle } from './knotportd-remote-install'
import type { InstallLockWait } from './remote-install-lock'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { KNOTPORTD_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-profile-preflight'
import { materializeKnotportdArtifact } from '../../knotportd/artifact-slots/knotportd-artifact-materializer'
import { readKnotportdBundleTarget } from './knotportd-deployment-target'
import { resolveKnotportdRuntimeTarget } from '../lifecycle/knotportd-runtime-target'
import {
  knotportdNodeRuntimeInstallOptions,
  type NodeRuntimeDownloadBudget
} from './knotportd-node-runtime-install-options'
import {
  knotportdActivationFenceExists,
  resolveKnotportdActivationReadinessTimeout,
  withKnotportdActivationLock
} from '../activation/knotportd-activation-lock'
import { activateInstalledKnotportd } from '../activation/knotportd-installed-activation'
import { knotportdActivationFenceRefusal } from '../activation/knotportd-activation-fence-hold'

export type KnotportdDeployOptions = {
  conn: KnotportdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  /** An already assembled bundle; otherwise materialize the packaged template for this host. */
  localKnotportdDir?: string
  /** The bundle's runtime target; read from `localKnotportdDir` or probed when absent. */
  target?: NodeRuntimeTarget
  /** Where the pinned runtime archive is cached; defaults beside the knotportd artifact cache. */
  runtimeCacheRoot?: string
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  /** Caller supplies a protocol-aware census; unanswered host evidence must never become zero live terminals. */
  census: KnotportdTerminalCensus
  /** Bind census to its incumbent record; a changed locked record makes earlier counts unverifiable. */
  censusRecord?: KnotportdActivationRecord
  /** WSL only: the record and fence this connect read moments ago; skips the same pre-upload reads. */
  preRead?: { record: KnotportdActivationRecord; fenceOpen: boolean }
  /** WSL only: a same-version deploy skips its fence; the caller's wake re-checks under its own. */
  sameVersionFencedByCaller?: boolean
  /** Recount under fence just before stopping the same incumbent; uploads may outdate initial counts and failures stay unverifiable. */
  recountCensus: () => Promise<KnotportdTerminalCensus>
  /** Best-effort reopen when incumbent keeps serving; admission also expires server-side. */
  releaseIncumbentAdmission: () => Promise<void>
  force?: KnotportdUpdateForce
  /** The Knotport app version activating, recorded so an older client never downgrades the host. */
  appVersion?: string
  /** Reapply version policy under lock because peer activation/stop may land during upload. */
  admitRecord?: (record: KnotportdActivationRecord, candidateVersion: string) => string | null
  readinessTimeoutMs?: number
  /** WSL only; SSH hosts always re-hash the runtime (see `installKnotportdBundle`). */
  recordedNodeRuntimeProbe?: boolean
  /** WSL only: bounded Node runtime downloads; SSH keeps the default timing. */
  nodeRuntimeDownload?: NodeRuntimeDownloadBudget
  /** WSL only: the host is a distro on this machine (see `installKnotportdBundle`). */
  localWslHost?: boolean
  /** Another install holds this version's lock; lets the UI say what the connect waits for. */
  onInstallLockWait?: (wait: InstallLockWait | null) => void
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  signal?: AbortSignal
}

export type KnotportdDeployResult =
  | { outcome: 'installed-and-activated'; fullVersion: string; verdict: KnotportdActivationVerdict }
  | { outcome: 'already-active'; fullVersion: string }
  | {
      outcome: 'installed-not-activated'
      fullVersion: string
      code: string
      reason: string
      /** The candidate's own preflight or launch check failed; a deferral never sets this. */
      startCheckFailed?: true
      /** This deploy uploaded the slot rather than finding it already installed. */
      freshlyInstalled?: true
      /** Full force may pass this uncounted-census deferral once the candidate proves no daemon. */
      forceable?: true
    }

export async function deployKnotportd(
  input: KnotportdDeployOptions,
  retryClearedFence = true
): Promise<KnotportdDeployResult> {
  const target =
    input.target ??
    (input.localKnotportdDir
      ? readKnotportdBundleTarget(input.localKnotportdDir)
      : await resolveKnotportdRuntimeTarget(input))
  const runtimeCacheRoot =
    input.runtimeCacheRoot ?? join(getAppEnvironment().getPath('userData'), 'knotportd-artifacts')
  const options = {
    ...input,
    target,
    readinessTimeoutMs: resolveKnotportdActivationReadinessTimeout(
      input.readinessTimeoutMs,
      KNOTPORTD_STARTUP_READINESS_TIMEOUT_MS
    ),
    ...knotportdNodeRuntimeInstallOptions(target, runtimeCacheRoot, input),
    localKnotportdDir:
      input.localKnotportdDir ??
      (await materializeKnotportdArtifact(target, { signal: input.signal }))
  }
  const fullVersion = readLocalFullVersion(options.localKnotportdDir)
  const remoteDir = computeRemoteInstallDir(
    KNOTPORTD_INSTALL_MODEL,
    options.remoteHome,
    fullVersion
  )
  const held = async (): Promise<KnotportdDeployResult> => {
    const { cleared, ...refusal } = await knotportdActivationFenceRefusal(options, 'update')
    // Retry one cleared abandoned fence; repeated abandonment must surface to the caller.
    if (cleared && retryClearedFence) {
      return deployKnotportd(
        {
          ...input,
          preRead: undefined,
          sameVersionFencedByCaller: undefined,
          target,
          localKnotportdDir: options.localKnotportdDir
        },
        false
      )
    }
    return { outcome: 'installed-not-activated', fullVersion, ...refusal }
  }
  // Refuse before upload, then re-read both admission inputs under fence.
  const preUploadRecord = options.preRead?.record ?? (await readKnotportdActivationRecord(options))
  const censusRecord = options.censusRecord ?? preUploadRecord
  // An unanswered probe only skips this shortcut; lock acquisition still arbitrates.
  if (
    !options.preRead?.fenceOpen &&
    (await knotportdActivationFenceExists(options).catch(() => false))
  ) {
    return held()
  }

  const installed = await installKnotportdBundle(options, fullVersion, remoteDir)
  if (options.sameVersionFencedByCaller && preUploadRecord.active === fullVersion) {
    return { outcome: 'already-active', fullVersion }
  }

  const result = await logKnotportdActivationOutcome(
    `update to ${fullVersion}`,
    () =>
      withKnotportdActivationLock(
        options,
        (lock) =>
          activateInstalledKnotportd({ ...options, censusRecord }, fullVersion, remoteDir, lock),
        held
      ),
    ['installed-and-activated', 'already-active']
  )
  return installed === 'uploaded' && result.outcome === 'installed-not-activated'
    ? { ...result, freshlyInstalled: true }
    : result
}
