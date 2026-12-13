/** Chooses what a supervised standalone server boots. A committed slot never falls through to the base tarball unproven. */
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../../../shared/app-lifecycle/identity/app-version'
import type { ServeRuntimeSelection } from '../../../../shared/remote-runtime/serve-supervisor/knotportd-local-serve-selection'
import {
  KNOTPORTD_STANDALONE_TARBALL_CORE_ARTIFACTS,
  KNOTPORTD_TARBALL_CORE_ARTIFACTS,
  parseKnotportdServerTarballManifest,
  type KnotportdServerTarballManifest
} from '../../../../shared/remote-runtime/serve-supervisor/knotportd-supervised-update-handoff'
import type { KnotportdActivationRecord } from '../../../../main/managed-server/activation/knotportd-activation-record'
import type { KnotportdHostTransport } from '../../../../main/managed-server/install/knotportd-host-transport'
import {
  computeRemoteInstallDir,
  createLocalKnotportdHostTransport,
  getRemoteHostPlatform,
  isRemoteInstallComplete,
  KNOTPORTD_INSTALL_MODEL,
  readKnotportdActivationRecordStrict,
  readRemoteKnotportdBuildHash,
  recoverInterruptedKnotportdActivation,
  rollBackUnchangedKnotportdActivation
} from '../../../../main/managed-server/knotportd-serve-update-runtime'
import type { RemoteHostPlatform } from '../../../../main/ssh/remote-host/ssh-remote-platform'
import { errorMessage } from '../../../../shared/errors/error-message'
import { isFile, resolveKnotportdSlotRuntime } from './serve-knotportd-pinned-runtime'
import {
  rememberSupervisorFenceTokens,
  supervisedKnotportdRecoveryOptions,
  supervisedKnotportdSlotOptions
} from './serve-knotportd-recovery-options'

export type ResolvedActiveKnotportdSlot = Extract<ServeRuntimeSelection, { kind: 'knotportd' }> & {
  slotDir: string
  nodeSha256: string | null
  appVersion: string
}

export type SupervisedKnotportdBootBlocked = {
  kind: 'blocked'
  code: string
  /** The slot the record names as active, when one could be read. */
  slot: string | null
  /** Another run or a later attempt may clear it; otherwise an operator must. */
  retry: boolean
  diagnostic: string
}

export type SupervisedKnotportdBoot =
  | {
      kind: 'base'
      reason:
        | 'not-node-tarball'
        | 'standalone-bun'
        | 'no-active-slot'
        | 'newer-base'
        | 'rolled-back'
    }
  | { kind: 'active'; slot: ResolvedActiveKnotportdSlot }
  | SupervisedKnotportdBootBlocked

type BootOptions = {
  appRoot: string
  userDataPath: string
  conn: KnotportdHostTransport
  host: RemoteHostPlatform
  log?: (line: string) => void
}

export async function readBaseTarballManifest(
  appRoot: string
): Promise<KnotportdServerTarballManifest | null> {
  try {
    const [raw] = await Promise.all([
      readFile(join(appRoot, 'VERSION'), 'utf8'),
      stat(join(appRoot, 'bin', 'knotport-ide'))
    ])
    return parseKnotportdServerTarballManifest(raw)
  } catch {
    return null
  }
}

/** Null names what is missing through `onMissing`; a slot is usable only with its executable runtime. */
async function resolveSlot(
  options: BootOptions,
  version: string,
  appVersion: string,
  onMissing: (what: string) => void
): Promise<ResolvedActiveKnotportdSlot | null> {
  const slotDir = computeRemoteInstallDir(KNOTPORTD_INSTALL_MODEL, options.userDataPath, version)
  const resolved = await resolveKnotportdSlotRuntime(options, slotDir)
  if (!resolved) {
    onMissing('its runtime executable')
    return null
  }
  const required = resolved.isStandalone
    ? KNOTPORTD_STANDALONE_TARBALL_CORE_ARTIFACTS
    : KNOTPORTD_TARBALL_CORE_ARTIFACTS
  const complete = await isRemoteInstallComplete(
    options.conn,
    { ...KNOTPORTD_INSTALL_MODEL, requiredArtifacts: () => [...required] },
    slotDir,
    options.host
  )
  if (!complete) {
    onMissing('a required slot file')
    return null
  }
  return {
    kind: 'knotportd',
    runtime: resolved.runtime,
    entry: resolved.entry,
    version,
    slotDir,
    nodeSha256: resolved.nodeSha256,
    appVersion
  }
}

/** Reconciles a journal or fence before anything reads the record; only an undo to the base hashes it. */
async function recoverInterruptedActivation(
  options: BootOptions,
  base: KnotportdServerTarballManifest
): Promise<SupervisedKnotportdBootBlocked | null> {
  const baseDir = join(options.appRoot, 'knotportd')
  const recovery = await recoverInterruptedKnotportdActivation({
    ...supervisedKnotportdRecoveryOptions(options),
    fallbackIncumbent: async () => ({
      version: base.knotportdVersion,
      remoteDir: baseDir,
      buildHash: await readRemoteKnotportdBuildHash(options, baseDir)
    })
  })
  if (recovery.outcome === 'none') {
    return null
  }
  if (recovery.outcome === 'recovered') {
    options.log?.(
      `[serve] Reconciled an interrupted server update (${recovery.resolution}, active ${recovery.activeVersion ?? 'base tarball'}).`
    )
    return null
  }
  return {
    kind: 'blocked',
    code: recovery.code,
    slot: null,
    retry: recovery.outcome === 'pending',
    diagnostic: `An interrupted server update is not reconciled (${recovery.code}): ${recovery.reason}`
  }
}

async function rollBackUnusableSlot(
  options: BootOptions,
  base: KnotportdServerTarballManifest,
  record: KnotportdActivationRecord,
  missing: string
): Promise<SupervisedKnotportdBoot> {
  const active = record.active ?? ''
  let predecessor: ResolvedActiveKnotportdSlot | null = null
  const result = await rollBackUnchangedKnotportdActivation(
    supervisedKnotportdSlotOptions(options),
    {
      activeVersion: active,
      provePredecessor: async (current) => {
        if (current.previous) {
          let lacks = ''
          predecessor = await resolveSlot(
            options,
            current.previous,
            current.previousAppVersion ?? base.appVersion,
            (what) => (lacks = what)
          )
          return predecessor
            ? { runtimeDir: predecessor.slotDir }
            : { refusal: `The previous slot ${current.previous} is missing ${lacks}.` }
        }
        const baseDir = join(options.appRoot, 'knotportd')
        const recorded = current.previousBase
        if (!recorded) {
          return { refusal: 'The record does not identify the base build this update replaced.' }
        }
        if (
          recorded.knotportdVersion !== base.knotportdVersion ||
          recorded.buildHash !== (await readRemoteKnotportdBuildHash(options, baseDir))
        ) {
          return {
            refusal: `The base tarball is no longer the ${recorded.knotportdVersion} build this update replaced.`
          }
        }
        // The launcher hash proves identity, not that the build can still run.
        const baseArtifacts =
          base.runtime === 'standalone-bun'
            ? KNOTPORTD_STANDALONE_TARBALL_CORE_ARTIFACTS
            : KNOTPORTD_TARBALL_CORE_ARTIFACTS
        const present = await Promise.all([
          ...baseArtifacts.map((artifact) => isFile(join(baseDir, artifact))),
          resolveKnotportdSlotRuntime(options, baseDir).then((runtime) => runtime !== null)
        ])
        return present.every(Boolean)
          ? { runtimeDir: baseDir }
          : { refusal: 'The base tarball is missing a file or the runtime it needs to run.' }
      }
    }
  )
  if (result.outcome === 'refused') {
    return {
      kind: 'blocked',
      code: result.code,
      slot: active,
      retry: result.retry,
      diagnostic:
        `Active server slot ${active} is missing ${missing} and was not rolled back ` +
        `(${result.code}): ${result.reason} The activation record` +
        `${record.snapshot ? ` and snapshot ${record.snapshot.dirName}` : ''} were left unchanged.`
    }
  }
  options.log?.(
    `[serve] Active server slot ${active} is missing ${missing}; profile state is unchanged, so rolled back to ${result.record.active ?? 'the base tarball'}.`
  )
  return predecessor
    ? { kind: 'active', slot: predecessor }
    : { kind: 'base', reason: 'rolled-back' }
}

export async function selectSupervisedKnotportdBoot(
  options: BootOptions
): Promise<SupervisedKnotportdBoot> {
  rememberSupervisorFenceTokens(options.userDataPath)
  const base = await readBaseTarballManifest(options.appRoot)
  if (!base) {
    return { kind: 'base', reason: 'not-node-tarball' }
  }
  let record: KnotportdActivationRecord
  const target = { conn: options.conn, host: options.host, remoteHome: options.userDataPath }
  try {
    // Checked first: recovery reads the record leniently and may commit over damage.
    await readKnotportdActivationRecordStrict(target)
    const interrupted = await recoverInterruptedActivation(options, base)
    if (interrupted) {
      return interrupted
    }
    record = await readKnotportdActivationRecordStrict(target)
  } catch (error) {
    return {
      kind: 'blocked',
      code: 'knotportd_boot_record_unreadable',
      slot: null,
      retry: false,
      diagnostic:
        `The server's activation state could not be read, so nothing was started and no slot was chosen: ${errorMessage(error)} ` +
        'The record, slots and snapshots were left unchanged; repair or remove the record to recover.'
    }
  }
  if (!record.active) {
    return { kind: 'base', reason: 'no-active-slot' }
  }
  const activeApp = record.activeAppVersion
  // Only a provably newer manual tarball outranks a committed slot.
  if (
    activeApp &&
    isValidAppVersion(activeApp) &&
    isValidAppVersion(base.appVersion) &&
    compareAppVersions(activeApp, base.appVersion) < 0
  ) {
    options.log?.(
      `[serve] Base tarball ${base.appVersion} is newer than active slot ${activeApp}; booting the base tarball.`
    )
    return { kind: 'base', reason: 'newer-base' }
  }
  let missing = ''
  const slot = await resolveSlot(
    options,
    record.active,
    activeApp ?? base.appVersion,
    (what) => (missing = what)
  )
  return slot ? { kind: 'active', slot } : rollBackUnusableSlot(options, base, record, missing)
}

/** Updates are supervised on Linux x64/arm64 only; everything else boots as it always has. */
export function selectThisSupervisedKnotportdBoot(
  appRoot: string,
  userDataPath: string,
  log: (line: string) => void = (line) => process.stderr.write(`${line}\n`)
): Promise<SupervisedKnotportdBoot> {
  if (process.platform !== 'linux' || (process.arch !== 'x64' && process.arch !== 'arm64')) {
    return Promise.resolve({ kind: 'base', reason: 'not-node-tarball' })
  }
  return selectSupervisedKnotportdBoot({
    appRoot,
    userDataPath,
    conn: createLocalKnotportdHostTransport(),
    host: getRemoteHostPlatform(`linux-${process.arch}`),
    log
  })
}
