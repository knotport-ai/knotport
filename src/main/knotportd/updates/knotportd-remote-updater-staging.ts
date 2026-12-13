import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'
import { errorMessage } from '../../../shared/errors/error-message'

import type { KnotportdTerminalCensus } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import {
  KNOTPORTD_REMOTE_DIRNAME,
  KNOTPORTD_STANDALONE_TARBALL_CORE_ARTIFACTS,
  KNOTPORTD_TARBALL_CORE_ARTIFACTS,
  knotportdCandidateAwaitsCommit
} from '../../../shared/remote-runtime/serve-supervisor/knotportd-supervised-update-handoff'
import { canonicalPath } from '../../filesystem/nearest-existing-realpath'
import { daemonRuntimeDirFor } from '../../daemon/endpoint/publication/daemon-runtime-dir'
import { listLiveDaemonGenerations } from '../../daemon/launch/daemon-generation-liveness'
import { readKnotportdActivationRecordStrict } from '../../managed-server/activation/knotportd-activation-record-store'
import type { KnotportdDaemonProtocolFacts } from '../../managed-server/activation/knotportd-daemon-protocol-crossing'
import type { KnotportdHostTransport } from '../../managed-server/install/knotportd-host-transport'
import { createLocalKnotportdHostTransport } from '../../managed-server/install/knotportd-local-host-transport'
import { readRemoteKnotportdBuildHash } from '../../managed-server/install/knotportd-remote-build-hash'
import { gcOldKnotportdVersions } from '../../managed-server/install/knotportd-remote-gc'
import { installKnotportdBundle } from '../../managed-server/install/knotportd-remote-install'
import { preflightInstalledKnotportd } from '../../managed-server/install/knotportd-remote-preflight'
import { KNOTPORTD_INSTALL_MODEL } from '../../managed-server/install/remote-install-model'
import { gcRemoteNodeRuntimeStore } from '../../managed-server/install/remote-node-runtime-store-gc'
import { computeRemoteInstallDir } from '../../managed-server/install/remote-versioned-install'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { downloadAndExtractKnotportdRelease } from './knotportd-release-archive'
import type { LinuxServerArch, KnotportdReleaseTarget } from './knotportd-release-source'
import { probeKnotportdRemoteStoreWritable } from './knotportd-remote-updater-eligibility'
import { assertKnotportdTerminalRestartSafe } from './knotportd-terminal-restart-safety'
import {
  slotVersionOwning,
  readSlotRuntimePins,
  readPendingCandidateVersion
} from './knotportd-remote-updater-slot-pins'

export type StagedKnotportdCandidate = {
  fullVersion: string
  appVersion: string
  buildHash: string
  remoteDir: string
  daemonProtocol: KnotportdDaemonProtocolFacts | null
  liveDaemonProtocols?: readonly number[] | null
}

/** Every work command must observe the cancel, including on a transport the caller built without it. */
function cancellableTransport(
  conn: KnotportdHostTransport | undefined,
  signal: AbortSignal | undefined
): KnotportdHostTransport {
  if (!conn) {
    return createLocalKnotportdHostTransport({ signal })
  }
  return signal && conn.operationSignal !== signal
    ? (conn.withOperationSignal?.(signal) ?? conn)
    : conn
}

export type StandaloneKnotportdGcResult =
  | { state: 'collected' }
  /** Nothing was removed because something live could not be tied to a slot. */
  | { state: 'blocked'; reason: string }

/** The one collector for a standalone profile's slots and runtimes, for staging and after a cutover settles. */
export async function gcStandaloneKnotportdSlots(options: {
  userDataPath: string
  host: RemoteHostPlatform
  /** The serving build's root: a slot, or the base package's knotportd directory. */
  installRoot: string
  /** Slots no record names yet, such as a staged candidate. */
  keepSlotDirs?: readonly string[]
  /** Cancels the collection; lock and claim release still complete. */
  signal?: AbortSignal
  conn?: KnotportdHostTransport
  listDaemonGenerations?: typeof listLiveDaemonGenerations
}): Promise<StandaloneKnotportdGcResult> {
  const { userDataPath, host, signal } = options
  signal?.throwIfAborted()
  const conn = cancellableTransport(options.conn, signal)
  const remoteRoot = await canonicalPath(join(userDataPath, KNOTPORTD_REMOTE_DIRNAME))
  const listGenerations = options.listDaemonGenerations ?? listLiveDaemonGenerations
  const generations = await listGenerations(daemonRuntimeDirFor(userDataPath))
  if (!generations) {
    return {
      state: 'blocked',
      reason: 'a terminal daemon generation could not be identified or proven stopped'
    }
  }
  const pinnedVersions = new Set<string>()
  for (const generation of generations) {
    // A daemon keeps running the bundle it started from, long after that slot stops being active or previous.
    const owner = generation.entryPath
      ? await slotVersionOwning(generation.entryPath, remoteRoot)
      : 'unknown'
    if (owner === 'unknown') {
      return {
        state: 'blocked',
        reason: `live terminal daemon v${generation.protocolVersion} runs from an unidentified bundle`
      }
    }
    if (owner !== 'outside') {
      pinnedVersions.add(owner.version)
    }
  }
  for (const dir of [options.installRoot, ...(options.keepSlotDirs ?? [])]) {
    const owner = await slotVersionOwning(dir, remoteRoot)
    if (owner !== 'unknown' && owner !== 'outside') {
      pinnedVersions.add(owner.version)
    }
  }
  let record
  try {
    record = await readKnotportdActivationRecordStrict({
      conn,
      host,
      remoteHome: userDataPath,
      signal
    })
    const pending = await readPendingCandidateVersion(userDataPath)
    if (pending) {
      pinnedVersions.add(pending)
    }
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    signal?.throwIfAborted()
    return { state: 'blocked', reason: errorMessage(error) }
  }
  for (const version of [record.active, record.previous]) {
    if (version) {
      pinnedVersions.add(version)
    }
  }
  const extraPinnedVersions = [...pinnedVersions]
  const nodeRuntimePins = await readSlotRuntimePins(userDataPath, extraPinnedVersions)
  await gcOldKnotportdVersions({
    conn,
    host,
    remoteHome: userDataPath,
    currentDirAbsPath: options.installRoot,
    record,
    extraPinnedVersions,
    nodeRuntimePins,
    removeIncomplete: true,
    signal
  })
  // With no slot left to name a runtime, the store still sweeps what nothing references.
  if (nodeRuntimePins.length === 0) {
    await gcRemoteNodeRuntimeStore(conn, host, userDataPath, { currentPins: [], signal })
  }
  signal?.throwIfAborted()
  return { state: 'collected' }
}

export async function stageAndPreflightKnotportdRelease(options: {
  userDataPath: string
  installRoot: string
  arch: LinuxServerArch
  host: RemoteHostPlatform
  release: KnotportdReleaseTarget
  /** Cancels download, install, preflight and cleanup work; owned locks are still released. */
  signal?: AbortSignal
  downloadRelease?: typeof downloadAndExtractKnotportdRelease
  conn?: KnotportdHostTransport
  installBundle?: typeof installKnotportdBundle
  preflight?: typeof preflightInstalledKnotportd
  readBuildHash?: typeof readRemoteKnotportdBuildHash
  collectTerminalCensus?: () => Promise<KnotportdTerminalCensus>
  gcUnpinnedSlots?: typeof gcStandaloneKnotportdSlots
  onPercent: (percent: number) => void
}): Promise<StagedKnotportdCandidate> {
  const { signal } = options
  if (!(await probeKnotportdRemoteStoreWritable(options.userDataPath, signal))) {
    throw new Error('Update storage directory is not writable.')
  }
  const serverTarget = options.arch === 'arm64' ? 'linux-arm64-glibc' : 'linux-x64-glibc'
  const downloadRelease = options.downloadRelease ?? downloadAndExtractKnotportdRelease
  const installBundle = options.installBundle ?? installKnotportdBundle
  const preflightSlot = options.preflight ?? preflightInstalledKnotportd
  const readBuildHash = options.readBuildHash ?? readRemoteKnotportdBuildHash
  const gcSlots = options.gcUnpinnedSlots ?? gcStandaloneKnotportdSlots
  const conn = cancellableTransport(options.conn, signal)
  let stagingDir: string | null = null
  let installedSlotDir: string | null = null

  try {
    const extracted = await downloadRelease({
      userDataPath: options.userDataPath,
      release: options.release,
      signal,
      onProgress: (percent) => options.onPercent(Math.min(90, percent))
    })
    stagingDir = extracted.stagingDir
    if (compareAppVersions(extracted.appVersion, options.release.version) !== 0) {
      throw new Error(
        `Downloaded archive version (${extracted.appVersion}) does not match requested release (${options.release.version}).`
      )
    }
    options.onPercent(92)
    const remoteDir = computeRemoteInstallDir(
      KNOTPORTD_INSTALL_MODEL,
      options.userDataPath,
      extracted.fullVersion,
      'posix'
    )
    installedSlotDir = remoteDir
    const isStandalone = extracted.runtime === 'standalone-bun'
    await installBundle(
      {
        conn,
        host: options.host,
        localKnotportdDir: extracted.knotportdDir,
        target: serverTarget,
        nodeRuntimeArchive: () => Promise.reject(new Error('Bundled Node runtime required.')),
        ...(isStandalone
          ? { requiredArtifacts: KNOTPORTD_STANDALONE_TARBALL_CORE_ARTIFACTS }
          : {
              bundledNodeExecutablePath: extracted.bundledNodeExecutablePath,
              expectedNodeSha256: extracted.nodeSha256,
              expectedNodeVersion: extracted.nodeVersion,
              requiredArtifacts: KNOTPORTD_TARBALL_CORE_ARTIFACTS
            }),
        skipExecutableChmod: true,
        signal
      },
      extracted.fullVersion,
      remoteDir
    )
    options.onPercent(96)
    const preflight = await preflightSlot({
      conn,
      host: options.host,
      remoteInstallDir: remoteDir,
      probeDaemonsUnder: options.userDataPath,
      fullVersion: extracted.fullVersion,
      expectedRuntimeIdentity: isStandalone
        ? { runtime: 'bun', runtimeVersion: '*' }
        : { runtime: 'node', runtimeVersion: extracted.nodeVersion },
      recordStartupQualification: true,
      signal
    })
    // Refused here, while the incumbent still serves: this build would not wait for the cutover's commit.
    if (!knotportdCandidateAwaitsCommit(preflight.candidateCommit)) {
      throw new Error(
        `Update ${options.release.version} cannot be applied automatically because that release does not support supervised updates. Update this server manually.`
      )
    }
    const candidateDaemonProtocol = preflight.daemonProtocol ?? null
    await assertKnotportdTerminalRestartSafe({
      targetVersion: options.release.version,
      candidateDaemonProtocol,
      hostDaemonProtocols: preflight.liveDaemonProtocols,
      collectTerminalCensus: options.collectTerminalCensus
    })
    const buildHash = await readBuildHash({ conn, host: options.host, signal }, remoteDir)
    signal?.throwIfAborted()
    return {
      fullVersion: extracted.fullVersion,
      appVersion: extracted.appVersion,
      buildHash,
      remoteDir,
      daemonProtocol: candidateDaemonProtocol,
      liveDaemonProtocols: preflight.liveDaemonProtocols
    }
  } catch (error) {
    if (installedSlotDir) {
      // The refused slot is unpinned here; a cancelled pass does nothing and a later one collects it.
      await gcSlots({
        userDataPath: options.userDataPath,
        host: options.host,
        installRoot: options.installRoot,
        conn,
        signal
      }).catch(() => undefined)
    }
    throw error
  } finally {
    if (stagingDir) {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
