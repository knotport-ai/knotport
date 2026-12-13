import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { preflightProfileStateRuntime } from '../../persistence/profile-state/startup/profile-state-runtime-preflight'
import {
  KNOTPORTD_RECORD_STARTUP_QUALIFICATION_ENV,
  KNOTPORTD_STARTUP_PREFLIGHT_FLAG,
  KNOTPORTD_PROFILE_PREFLIGHT_TIMEOUT_MS,
  parseKnotportdProfilePreflight,
  knotportdProfilePreflightResponseSchema,
  type KnotportdPreflightRuntimeIdentity,
  type KnotportdProfilePreflightResponse
} from '../../../shared/remote-runtime/knotportd-distribution/knotportd-profile-preflight'
import { readKnotportdArtifactIdentity } from '../artifact-slots/knotportd-artifact-identity'
import { KNOTPORTD_EXIT_CONFIGURATION } from '../serve-startup/knotportd-configuration-exit'
import {
  KNOTPORTD_SERVER_ENTRY_FILENAME,
  KNOTPORTD_VERSION_FILENAME
} from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import { KNOTPORTD_CANDIDATE_COMMIT_PROOF } from '../../../shared/remote-runtime/serve-supervisor/knotportd-supervised-update-handoff'
import { KNOTPORTD_NODE_RUNTIME_IDENTITY } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-node-runtime-identity'
import { isBunCompiledExecutable } from '../../../shared/runtime/bun-compiled-executable'
import { deleteEnvKeys } from '../../../shared/runtime/install-sibling-require'
import { runProcess } from '@knotport/process-host'
import { preflightKnotportdNativeRuntime } from '../native-runtime/knotportd-runtime-native-preflight'
import { knotportdCompileCacheEnv } from './knotportd-compile-cache'
import {
  consumeKnotportdStartupQualification,
  discardKnotportdStartupQualification,
  isQualifiableKnotportdSlot,
  knotportdStartupQualificationKey,
  knotportdStartupQualificationUnchangedBy,
  recordKnotportdStartupQualification
} from './knotportd-startup-qualification'
import {
  isRunningAsBundledKnotportdRuntime,
  KnotportdBundledRuntimeError,
  resolveBundledKnotportdSlot
} from './knotportd-bundled-runtime'

let pendingQualification: { directory: string; key: string } | null = null
// The last marker write; recording fails open, so it never rejects.
let markerRecording: Promise<void> = Promise.resolve()

/** Qualify packaged startup before touching profile indexes, data-root locks or imports. */
export async function preflightBundledKnotportdStartup(): Promise<boolean> {
  const directory = resolveBundledKnotportdSlot()
  if (!isRunningAsBundledKnotportdRuntime(directory)) {
    return false
  }
  const identity = await readInstalledVersion(directory)
  // Windows' child also proves the process identity table, which depends on host services.
  const key =
    process.platform === 'win32' || !(await isQualifiableKnotportdSlot(directory))
      ? null
      : await knotportdStartupQualificationKey(directory, identity).catch(() => null)
  if (key && (await consumeKnotportdStartupQualification(directory, key))) {
    pendingQualification = { directory, key }
    return true
  }
  try {
    await runStartupPreflightChild(directory, identity)
  } catch (error) {
    if (key) {
      await discardKnotportdStartupQualification(directory)
    }
    throw error
  }
  pendingQualification = key ? { directory, key } : null
  return false
}

/** node-pty failed to load at spawn: the next launch must re-probe and report why. */
export async function discardBundledKnotportdStartupQualification(): Promise<void> {
  pendingQualification = null
  // A record still renaming its marker into place would recreate it after an earlier unlink.
  await markerRecording
  const directory = resolveBundledKnotportdSlot()
  if (process.platform !== 'win32' && (await isQualifiableKnotportdSlot(directory))) {
    await discardKnotportdStartupQualification(directory)
  }
}

/** A launch whose node-pty probe did not pass must not let the next one skip either probe. */
export function forgetBundledKnotportdStartupQualification(): void {
  pendingQualification = null
}

function currentKnotportdPreflightRuntimeIdentity(): KnotportdPreflightRuntimeIdentity {
  return isBunCompiledExecutable()
    ? { runtime: 'bun', runtimeVersion: process.versions.bun ?? process.versions.node }
    : KNOTPORTD_NODE_RUNTIME_IDENTITY
}

async function runStartupPreflightChild(directory: string, identity: string): Promise<void> {
  const nonce = randomUUID()
  const compiled = isBunCompiledExecutable()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    KNOTPORT_BACKGROUND_LAUNCH: '1',
    ...knotportdCompileCacheEnv(directory)
  }
  if (compiled) {
    deleteEnvKeys(env, ['BUN_BE_BUN', 'BUN_OPTIONS'])
  }
  // Keep disposable SQLite ownership and native state out of the serving process.
  const result = await runProcess({
    program: process.execPath,
    args: compiled
      ? [KNOTPORTD_STARTUP_PREFLIGHT_FLAG, nonce]
      : [join(directory, KNOTPORTD_SERVER_ENTRY_FILENAME), KNOTPORTD_STARTUP_PREFLIGHT_FLAG, nonce],
    // Reuse the serving runtime code cache for this identical bundle.
    env,
    timeoutMs: KNOTPORTD_PROFILE_PREFLIGHT_TIMEOUT_MS,
    maxOutputBytes: 64 * 1024,
    terminationBarrier: true
  })
  if (result.code !== 0 || result.timedOut || result.outputTruncated) {
    const Failure =
      result.code === KNOTPORTD_EXIT_CONFIGURATION ? KnotportdBundledRuntimeError : Error
    throw new Failure(`The bundled Knotport runtime failed readiness: ${result.stderr}`)
  }
  try {
    parseKnotportdProfilePreflight(
      result.stdout,
      nonce,
      currentKnotportdPreflightRuntimeIdentity(),
      identity
    )
  } catch (cause) {
    throw new KnotportdBundledRuntimeError(
      'The bundled runtime returned invalid readiness identity',
      {
        cause
      }
    )
  }
}

/** Call once readiness is published: only a launch that got there lets the next one skip. */
export async function confirmBundledKnotportdStartupQualified(): Promise<void> {
  const qualified = pendingQualification
  pendingQualification = null
  if (qualified) {
    markerRecording = recordKnotportdStartupQualification(qualified.directory, qualified.key)
    await markerRecording
  }
}

export async function runKnotportdProfilePreflight(
  nonce: string | undefined,
  options: { nativeFeatures?: boolean; servedUserDataPath?: string } = {}
): Promise<void> {
  const checkedNonce = z.string().uuid().parse(nonce)
  const directory = resolveBundledKnotportdSlot()
  // Host Node rollback launchers do not serve the bundled slot.
  const bundled = isRunningAsBundledKnotportdRuntime(directory)
  const fullCheck = async () => {
    let artifactVersion: string
    try {
      artifactVersion = await readKnotportdArtifactIdentity(directory)
    } catch (cause) {
      throw new KnotportdBundledRuntimeError(
        'The bundled Knotport artifacts are incomplete or altered',
        {
          cause
        }
      )
    }
    const result = await preflightProfileStateRuntime()
    if (bundled) {
      await preflightKnotportdNativeRuntime(options)
    }
    return { artifactVersion, result }
  }
  // A stager asks the candidate itself to vouch for the slot it just fully checked.
  const installed =
    options.nativeFeatures === true &&
    process.env[KNOTPORTD_RECORD_STARTUP_QUALIFICATION_ENV] === '1' &&
    process.platform !== 'win32' &&
    (await isQualifiableKnotportdSlot(directory)) &&
    bundled
      ? await readInstalledVersion(directory)
      : null
  const { value, key } =
    installed === null
      ? { value: await fullCheck(), key: null }
      : await knotportdStartupQualificationUnchangedBy(directory, installed, fullCheck)
  const { artifactVersion, result } = value
  const startupQualified = key !== null && artifactVersion === installed
  if (startupQualified) {
    await recordKnotportdStartupQualification(directory, key)
  }
  const runtimeIdentity = isBunCompiledExecutable()
    ? { runtime: 'bun' as const, runtimeVersion: process.versions.bun ?? process.versions.node }
    : { runtime: 'node' as const, runtimeVersion: process.versions.node }
  const servedDaemonProbe =
    options.servedUserDataPath === undefined
      ? null
      : await readServedDaemonProbe(options.servedUserDataPath)
  const response: KnotportdProfilePreflightResponse = {
    type: 'knotport_profile_state_ready',
    nonce: checkedNonce,
    ...runtimeIdentity,
    artifactVersion,
    ...result,
    ...(servedDaemonProbe === null ? {} : servedDaemonProbe),
    candidateCommit: KNOTPORTD_CANDIDATE_COMMIT_PROOF,
    ...(startupQualified ? { startupQualified } : {})
  }
  console.log(JSON.stringify(response))
}

/** The served data root, never this probe's own, decides which daemons a restart must reach. */
async function readServedDaemonProbe(servedUserDataPath: string): Promise<{
  liveDaemonProtocols: number[] | null
  daemonProtocol?: { protocolVersion: number; previousProtocolVersions: number[] }
}> {
  // A failed probe leaves the crossing unverifiable; it must not fail the candidate itself.
  try {
    // Import lazily: startup preflight loads this module and needs no daemon code.
    const [{ listLiveDaemonProtocols }, { daemonRuntimeDirFor }, protocol] = await Promise.all([
      import('../../daemon/launch/daemon-generation-liveness'),
      import('../../daemon/endpoint/publication/daemon-runtime-dir'),
      import('../../daemon/protocol/daemon-protocol-version')
    ])
    const daemonProtocol = {
      protocolVersion: protocol.PROTOCOL_VERSION,
      previousProtocolVersions: [...protocol.PREVIOUS_DAEMON_PROTOCOL_VERSIONS]
    }
    const liveDaemonProtocols = await listLiveDaemonProtocols(
      daemonRuntimeDirFor(servedUserDataPath),
      [protocol.PROTOCOL_VERSION, ...protocol.PREVIOUS_DAEMON_PROTOCOL_VERSIONS]
    ).catch(() => null)
    return { liveDaemonProtocols, daemonProtocol }
  } catch {
    return { liveDaemonProtocols: null }
  }
}

async function readInstalledVersion(directory: string): Promise<string> {
  try {
    return knotportdProfilePreflightResponseSchema.shape.artifactVersion.parse(
      (await readFile(join(directory, KNOTPORTD_VERSION_FILENAME), 'utf8')).trim()
    )
  } catch (cause) {
    throw new KnotportdBundledRuntimeError(
      'The installed Knotport artifact version is missing or invalid',
      {
        cause
      }
    )
  }
}
