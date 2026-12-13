// Wait on-host in one bounded exec; repeated SSH polling spawned process bursts and triggered Windows EDR.
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import {
  KNOTPORTD_PID_FILENAME,
  KNOTPORTD_PID_MACHINE_FILENAME,
  KNOTPORTD_READINESS_FILENAME,
  KNOTPORTD_READINESS_MAX_BYTES,
  KNOTPORTD_LAUNCH_MACHINE_COMMAND,
  POSIX_NO_SUCH_PROCESS_CASE
} from './knotportd-remote-host-support'
import {
  parseKnotportdReadinessOutput,
  readKnotportdReadinessCommand,
  type KnotportdReadinessParse
} from './knotportd-remote-launch'
import {
  knotportdWindowsSlotOpCommand,
  readKnotportdWindowsEncodedAnswer
} from './knotportd-remote-windows-node'
import { KNOTPORTD_WINDOWS_READINESS_MARKER } from '../host-state/knotportd-windows-host-script'

// Stay below the 30-second exec timeout so waits can answer before channel expiry.
export const KNOTPORTD_READINESS_WAIT_MAX_SECONDS = 20

const KNOTPORTD_LAUNCH_EXITED_MARKER = 'KNOTPORTD_LAUNCH_EXITED'

function posixReadinessWaitCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  waitSeconds: number
): string {
  const file = quotePosixShell(joinRemotePath(host, remoteInstallDir, KNOTPORTD_READINESS_FILENAME))
  const read = `head -c ${KNOTPORTD_READINESS_MAX_BYTES + 1} ${file} 2>/dev/null`
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, KNOTPORTD_PID_FILENAME))
  const pidMachine = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, KNOTPORTD_PID_MACHINE_FILENAME)
  )
  return [
    // Fail early only on proven exit from the launching machine; shared homes and unverified PIDs must keep waiting.
    `knotportd_launch_here() { knotportd_recorded=$(cat ${pidMachine} 2>/dev/null) && [ -n "$knotportd_recorded" ] && [ "$knotportd_recorded" = "$(${KNOTPORTD_LAUNCH_MACHINE_COMMAND} 2>/dev/null)" ]; };`,
    `knotportd_launch_exited() { knotportd_launch_here || return 1; pid=$(cat ${pidFile} 2>/dev/null); case "$pid" in "" | *[!0-9]*) return 1;; esac;`,
    `probe_error=$(LC_ALL=C kill -0 "$pid" 2>&1) || { case "$probe_error" in ${POSIX_NO_SUCH_PROCESS_CASE}) return 0;; esac; return 1; };`,
    'case "$(ps -o stat= -p "$pid" 2>/dev/null)" in Z*) return 0;; esac; return 1; };',
    // Probe fractional sleep once; POSIX hosts may support only integer seconds.
    'if sleep 0.05 2>/dev/null; then knotportd_readiness_wait_step=0.05; knotportd_readiness_full_every=5;',
    'else knotportd_readiness_wait_step=1; knotportd_readiness_full_every=1; fi;',
    // Bound elapsed time, not iterations: slow filesystem reads otherwise overrun the client exec deadline.
    `knotportd_readiness_wait_end=$(($(date +%s) + ${waitSeconds})); knotportd_readiness_polls=0;`,
    // Between full checks (every 0.25 s) only a builtin test watches for the file, so polling spawns nothing.
    `while :; do if [ -s ${file} ] || [ $((knotportd_readiness_polls % knotportd_readiness_full_every)) -eq 0 ]; then`,
    '[ "$(date +%s)" -lt "$knotportd_readiness_wait_end" ] || break;',
    `[ "$(${read} | wc -l)" -gt 0 ] && break;`,
    `[ "$(${read} | wc -c)" -gt ${KNOTPORTD_READINESS_MAX_BYTES} ] && break;`,
    `knotportd_launch_exited && { echo ${KNOTPORTD_LAUNCH_EXITED_MARKER}; break; };`,
    'fi; knotportd_readiness_polls=$((knotportd_readiness_polls + 1)); sleep "$knotportd_readiness_wait_step"; done;',
    `${read} || true`
  ].join(' ')
}

export function knotportdReadinessWaitCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  waitSeconds: number
): string {
  const seconds = Math.max(
    0,
    Math.min(KNOTPORTD_READINESS_WAIT_MAX_SECONDS, Math.ceil(waitSeconds))
  )
  if (!isWindowsRemoteHost(host)) {
    return posixReadinessWaitCommand(host, remoteInstallDir, seconds)
  }
  return knotportdWindowsSlotOpCommand(host, remoteInstallDir, 'readiness-wait', [
    joinRemotePath(host, remoteInstallDir, KNOTPORTD_READINESS_FILENAME),
    String(KNOTPORTD_READINESS_MAX_BYTES),
    String(seconds)
  ])
}

export function parseKnotportdReadinessWaitOutput(
  host: RemoteHostPlatform,
  output: string
): KnotportdReadinessParse {
  return parseKnotportdReadinessOutput(
    isWindowsRemoteHost(host)
      ? (readKnotportdWindowsEncodedAnswer(output, KNOTPORTD_WINDOWS_READINESS_MARKER) ?? '')
      : withoutLaunchExitedMarker(output)
  )
}

export function knotportdLaunchExitedDuringWait(host: RemoteHostPlatform, output: string): boolean {
  return !isWindowsRemoteHost(host) && output.startsWith(`${KNOTPORTD_LAUNCH_EXITED_MARKER}\n`)
}

function withoutLaunchExitedMarker(output: string): string {
  return output.startsWith(`${KNOTPORTD_LAUNCH_EXITED_MARKER}\n`)
    ? output.slice(KNOTPORTD_LAUNCH_EXITED_MARKER.length + 1)
    : output
}

export function readKnotportdReadinessNowCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  // Windows host wait with zero delay substitutes for the unavailable head command.
  return isWindowsRemoteHost(host)
    ? knotportdReadinessWaitCommand(host, remoteInstallDir, 0)
    : readKnotportdReadinessCommand(host, remoteInstallDir)
}
