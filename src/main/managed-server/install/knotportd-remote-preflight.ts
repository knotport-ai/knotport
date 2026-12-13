import { randomUUID } from 'node:crypto'
import { KNOTPORTD_NODE_RUNTIME_IDENTITY } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-node-runtime-identity'
import { KNOTPORTD_NODE_RUNTIME_MARKER_FILENAME } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import { KNOTPORTD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-standalone-executable'
import {
  KNOTPORTD_PROFILE_PREFLIGHT_FLAG,
  KNOTPORTD_PROFILE_PREFLIGHT_TIMEOUT_MS,
  KNOTPORTD_RECORD_STARTUP_QUALIFICATION_ENV,
  parseKnotportdProfilePreflight,
  type KnotportdPreflightRuntimeIdentity,
  type KnotportdProfilePreflightResponse
} from '../../../shared/remote-runtime/knotportd-distribution/knotportd-profile-preflight'
import { assertPosixKnotportdHost } from './knotportd-remote-host-support'
import {
  knotportdWindowsNodeCommandLine,
  knotportdWindowsSlotOpCommand,
  readKnotportdWindowsEncodedAnswer
} from './knotportd-remote-windows-node'
import { readWindowsKnotportdSlotEntry } from './knotportd-remote-launch-windows'
import { KNOTPORTD_WINDOWS_RUNTIME_MARKER } from '../host-state/knotportd-windows-host-script'
import {
  knotportdNodeSlotRuntimeCommand,
  selectKnotportdSlotEntryCommand
} from './knotportd-remote-runtime'
import { execCommand, isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { SYSTEM_SSH_TRANSPORT_EXIT_CODE } from '../../ssh/system-transport/system-ssh-operation-lifecycle'
import { errorMessage } from '../../../shared/errors/error-message'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import type { KnotportdHostTransport } from './knotportd-host-transport'

/** The preflight timed out or lost its channel before the host answered, so it proves nothing about the host. */
export class KnotportdPreflightUnansweredError extends Error {
  constructor(cause: unknown) {
    super(errorMessage(cause), { cause })
    this.name = 'KnotportdPreflightUnansweredError'
  }
}

export function knotportdProfilePreflightCommand(
  host: RemoteHostPlatform,
  directory: string,
  nonce: string,
  probeDaemonsUnder?: string,
  recordStartupQualification = false
): string {
  assertPosixKnotportdHost(host)
  const standalone = quotePosixShell(
    joinRemotePath(host, directory, KNOTPORTD_STANDALONE_POSIX_EXECUTABLE)
  )
  // New candidates use either a standalone binary or pinned Node; host Node fallback could mask an incomplete slot.
  const marker = quotePosixShell(
    joinRemotePath(host, directory, KNOTPORTD_NODE_RUNTIME_MARKER_FILENAME)
  )
  const launch = [
    'KNOTPORT_BACKGROUND_LAUNCH=1',
    ...(recordStartupQualification ? [`${KNOTPORTD_RECORD_STARTUP_QUALIFICATION_ENV}=1`] : []),
    '"$knotportd_runtime"',
    '${knotportd_entry:+"$knotportd_entry"}',
    KNOTPORTD_PROFILE_PREFLIGHT_FLAG,
    quotePosixShell(nonce),
    ...(probeDaemonsUnder === undefined ? [] : [quotePosixShell(probeDaemonsUnder)])
  ].join(' ')
  return (
    `if [ -x ${standalone} ]; then knotportd_runtime=${standalone}; knotportd_entry=; ` +
    `elif [ -e ${marker} ]; then ${knotportdNodeSlotRuntimeCommand(host, directory)}${selectKnotportdSlotEntryCommand(host, directory)}; ` +
    `else exit 78; fi; unset BUN_BE_BUN BUN_OPTIONS; ${launch}`
  )
}

/** Qualify the candidate; given the served data root, it also names the daemon generations alive there. */
export async function preflightInstalledKnotportd(options: {
  conn: KnotportdHostTransport
  host: RemoteHostPlatform
  remoteInstallDir: string
  probeDaemonsUnder?: string
  /** POSIX only: the candidate records its startup qualification once its full check passes. */
  recordStartupQualification?: boolean
  fullVersion: string
  /** Override for cross-version updates whose bundled Node differs from the running build's pin. */
  expectedRuntimeIdentity?: KnotportdPreflightRuntimeIdentity
  signal?: AbortSignal
}): Promise<KnotportdProfilePreflightResponse> {
  const nonce = randomUUID()
  const command = isWindowsRemoteHost(options.host)
    ? await windowsKnotportdProfilePreflightCommand(options, nonce)
    : knotportdProfilePreflightCommand(
        options.host,
        options.remoteInstallDir,
        nonce,
        options.probeDaemonsUnder,
        options.recordStartupQualification
      )
  const output = await execPreflightCommand(options.conn, command, {
    signal: options.signal,
    timeoutMs: KNOTPORTD_PROFILE_PREFLIGHT_TIMEOUT_MS,
    wrapCommand: !isWindowsRemoteHost(options.host)
  })
  return parseKnotportdProfilePreflight(
    output,
    nonce,
    options.expectedRuntimeIdentity ?? [
      KNOTPORTD_NODE_RUNTIME_IDENTITY,
      { runtime: 'bun', runtimeVersion: '*' }
    ],
    options.fullVersion
  )
}

async function execPreflightCommand(
  conn: KnotportdHostTransport,
  command: string,
  options: NonNullable<Parameters<typeof execCommand>[2]>
): Promise<string> {
  const systemSsh = conn.usesSystemSshTransport?.() === true
  try {
    return await execCommand(conn, command, options)
  } catch (error) {
    // Only the remote command's own exit is the host's answer; OpenSSH exits 255 for itself.
    const hostExited =
      isSshCommandExitError(error) &&
      !(systemSsh && error.exitCode === SYSTEM_SSH_TRANSPORT_EXIT_CODE)
    if (hostExited || options.signal?.aborted) {
      throw error
    }
    throw new KnotportdPreflightUnansweredError(error)
  }
}

// Windows uses plain argv; knotportd opens no window and needs no background-launch environment.
async function windowsKnotportdProfilePreflightCommand(
  options: {
    conn: KnotportdHostTransport
    host: RemoteHostPlatform
    remoteInstallDir: string
    probeDaemonsUnder?: string
    signal?: AbortSignal
  },
  nonce: string
): Promise<string> {
  const { host, remoteInstallDir } = options
  const slotAnswer = await execPreflightCommand(
    options.conn,
    knotportdWindowsSlotOpCommand(host, remoteInstallDir, 'slot-runtime', [remoteInstallDir]),
    { signal: options.signal, wrapCommand: false }
  )
  const runtime = readKnotportdWindowsEncodedAnswer(slotAnswer, KNOTPORTD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this knotportd slot needs.')
  }
  const slotEntry = readWindowsKnotportdSlotEntry(slotAnswer, host, remoteInstallDir)
  return knotportdWindowsNodeCommandLine(runtime, [
    ...(slotEntry ? [slotEntry] : []),
    KNOTPORTD_PROFILE_PREFLIGHT_FLAG,
    nonce,
    ...(options.probeDaemonsUnder === undefined ? [] : [options.probeDaemonsUnder])
  ])
}
