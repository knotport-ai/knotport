// Win32-OpenSSH kills session jobs; require native breakaway without WMI/PowerShell, then record PID plus creation time.
import {
  KNOTPORTD_WINDOWS_BREAKAWAY_CONTRACT,
  parseWindowsBreakawayLaunchReport,
  WINDOWS_BREAKAWAY_ENV_FLAG,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG,
  WINDOWS_BREAKAWAY_PROCESS_FILE_FLAG,
  WINDOWS_BREAKAWAY_STDERR_FLAG,
  WINDOWS_BREAKAWAY_STDERR_KEEP_PREVIOUS_FLAG,
  WINDOWS_BREAKAWAY_STDOUT_FLAG
} from '../../../shared/remote-runtime/knotportd-lifecycle/windows-breakaway-launch'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  knotportdWindowsNodeCommandLine,
  knotportdWindowsSlotOpCommand,
  readKnotportdWindowsEncodedAnswer
} from './knotportd-remote-windows-node'
import {
  KNOTPORTD_WINDOWS_ENTRY_MARKER,
  KNOTPORTD_WINDOWS_RUNTIME_MARKER
} from '../host-state/knotportd-windows-host-script'
import {
  KNOTPORTD_LOG_FILENAME,
  KNOTPORTD_READINESS_FILENAME,
  KNOTPORTD_WINDOWS_PROCESS_FILENAME
} from './knotportd-remote-host-support'
import { knotportdManagedLaunchEnv, type KnotportdLaunchSpec } from './knotportd-remote-launch'
import { KNOTPORTD_WINDOWS_LAUNCH_REFUSED_CODE } from '../../knotportd/diagnostics/knotportd-host-unavailable'

export class KnotportdWindowsLaunchRefusedError extends Error {
  readonly code = KNOTPORTD_WINDOWS_LAUNCH_REFUSED_CODE
  constructor(reason: string) {
    super(
      `The Windows host refused to start knotportd outside the SSH session (${reason}). knotportd needs ` +
        'a job that allows breakaway and a slot with the process-tree launcher; it never falls ' +
        'back to WMI.'
    )
    this.name = 'KnotportdWindowsLaunchRefusedError'
  }
}

/** The launcher reported that it could not start knotportd. */
export class KnotportdWindowsLaunchFailedError extends Error {
  constructor(detail: string) {
    super(`knotportd's Windows launcher did not start the candidate: ${detail}.`)
    this.name = 'KnotportdWindowsLaunchFailedError'
  }
}

/** Resolve pinned slot runtime and remove stale instance-stop intent before launch. */
export function windowsKnotportdLaunchRuntimeCommand(
  host: RemoteHostPlatform,
  slotDir: string
): string {
  return knotportdWindowsSlotOpCommand(host, slotDir, 'slot-runtime', [
    slotDir,
    'clear-stop-request'
  ])
}

export function readWindowsKnotportdSlotRuntime(output: string): string {
  const runtime = readKnotportdWindowsEncodedAnswer(output, KNOTPORTD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this knotportd slot needs.')
  }
  return runtime
}

/** Older host scripts omit entry, implying the legacy single-file launcher. */
export function readWindowsKnotportdSlotEntry(
  output: string,
  host: RemoteHostPlatform,
  slotDir: string
): string {
  return (
    readKnotportdWindowsEncodedAnswer(output, KNOTPORTD_WINDOWS_ENTRY_MARKER) ??
    joinRemotePath(host, slotDir, 'knotportd.js')
  )
}

export function windowsKnotportdLaunchCommand(
  host: RemoteHostPlatform,
  spec: KnotportdLaunchSpec,
  slotRuntime: string,
  slotEntry = joinRemotePath(host, spec.remoteInstallDir, 'knotportd.js')
): string {
  const dir = spec.remoteInstallDir
  return knotportdWindowsNodeCommandLine(slotRuntime, [
    ...(slotEntry ? [slotEntry] : []),
    WINDOWS_BREAKAWAY_LAUNCH_FLAG,
    // CREATE_ALWAYS removes stale readiness before the launcher returns.
    WINDOWS_BREAKAWAY_STDOUT_FLAG,
    joinRemotePath(host, dir, KNOTPORTD_READINESS_FILENAME),
    WINDOWS_BREAKAWAY_STDERR_FLAG,
    joinRemotePath(host, dir, KNOTPORTD_LOG_FILENAME),
    // Preserve previous stderr for crash diagnosis across restart.
    WINDOWS_BREAKAWAY_STDERR_KEEP_PREVIOUS_FLAG,
    WINDOWS_BREAKAWAY_PROCESS_FILE_FLAG,
    joinRemotePath(host, dir, KNOTPORTD_WINDOWS_PROCESS_FILENAME),
    WINDOWS_BREAKAWAY_ENV_FLAG,
    `KNOTPORT_VERSION=${spec.fullVersion}`,
    WINDOWS_BREAKAWAY_ENV_FLAG,
    `KNOTPORT_USER_DATA=${spec.userDataDir}`,
    ...knotportdManagedLaunchEnv(spec).flatMap(([name, value]) => [
      WINDOWS_BREAKAWAY_ENV_FLAG,
      `${name}=${value}`
    ]),
    KNOTPORTD_WINDOWS_BREAKAWAY_CONTRACT.argsFlag,
    '--json',
    '--bind',
    spec.bindHost,
    '--port',
    String(spec.port)
  ])
}

export function hasWindowsKnotportdLaunchReport(output: string): boolean {
  return parseWindowsBreakawayLaunchReport(KNOTPORTD_WINDOWS_BREAKAWAY_CONTRACT, output) !== null
}

/** Return launched PID or surface native-breakaway refusal/failure. */
export function readWindowsKnotportdLaunchReport(output: string): number {
  const report = parseWindowsBreakawayLaunchReport(KNOTPORTD_WINDOWS_BREAKAWAY_CONTRACT, output)
  if (report?.method === 'breakaway') {
    return report.pid
  }
  if (report?.method === 'unavailable') {
    throw new KnotportdWindowsLaunchRefusedError(
      report.step ? `${report.reason} at ${report.step}` : report.reason
    )
  }
  if (report?.method === 'failed') {
    throw new KnotportdWindowsLaunchFailedError(
      `${report.reason}${report.step ? ` at ${report.step}` : ''} (code ${String(report.code ?? 0)})`
    )
  }
  throw new Error("knotportd's Windows launcher did not start the candidate: no launch report.")
}
