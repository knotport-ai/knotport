// Redirect detached candidate stdout to its version directory so readiness does not hold SSH open.
import type { KnotportdLaunchEnvEntry } from './knotportd-host-transport'
import {
  KNOTPORTD_LAUNCHER_FILENAME,
  KNOTPORTD_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import { KNOTPORTD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  remoteBasename,
  remoteDirname,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { KNOTPORTD_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/knotportd-server-launch-env'
import {
  assertPosixKnotportdHost as assertPosixHost,
  KNOTPORTD_LOG_FILENAME,
  KNOTPORTD_PID_FILENAME,
  KNOTPORTD_LAUNCH_MACHINE_COMMAND,
  KNOTPORTD_PID_MACHINE_FILENAME,
  KNOTPORTD_READINESS_FILENAME,
  KNOTPORTD_READINESS_MAX_BYTES,
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from './knotportd-remote-host-support'
import {
  posixSlotProcessScanShellFunction,
  writeKnotportdPidAtomicallyCommand
} from './knotportd-remote-pid-marker'
import type { ServeReadiness } from '../../server/serve-readiness'
import { selectKnotportdSlotRuntimeCommand } from './knotportd-remote-runtime'
import { KNOTPORTD_STOP_REQUEST_FILENAME } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import { knotportdWindowsSlotOpCommand } from './knotportd-remote-windows-node'
import {
  captureKnotportdLaunchSshSessionCommand,
  recordsKnotportdLaunchSshSession,
  writeKnotportdLaunchSshSessionCommand
} from './knotportd-launch-ssh-session'
import {
  KNOTPORTD_E2E_IDLE_TIMEOUT_ENV,
  readKnotportdE2EIdleTimeoutMs
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-idle-exit'
import { KNOTPORTD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/knotportd-managed-launch-env'

export type KnotportdLaunchSpec = {
  remoteInstallDir: string
  nodePath: string
  fullVersion: string
  /** Shared across versions; rollback requires a snapshot. */
  userDataDir: string
  bindHost: string
  port: number
  /** Shared activation fence; managed SSH launches may idle out. */
  activationRoot: string
}

/** Older knotportd versions ignore these launch variables. */
export function knotportdManagedLaunchEnv(
  spec: KnotportdLaunchSpec,
  env: NodeJS.ProcessEnv = process.env
): [string, string][] {
  const e2eTimeout = readKnotportdE2EIdleTimeoutMs(env)
  return [
    [KNOTPORTD_MANAGED_ACTIVATION_ROOT_ENV, spec.activationRoot],
    ...(e2eTimeout === null
      ? []
      : [[KNOTPORTD_E2E_IDLE_TIMEOUT_ENV, String(e2eTimeout)] satisfies [string, string]])
  ]
}

/** WSL without systemd kills nohup children with wsl.exe --exec; use a separate session. */
export type KnotportdLaunchDetach = 'nohup' | 'setsid'

const KNOTPORTD_SETSID_PID_WAIT_TRIES = 100

/** Halving V8's 16 MB semi-spaces saves ~30 MB idle RSS; a CLI flag because the heap cannot be resized later. */
export const KNOTPORTD_RUNTIME_V8_FLAGS = '--max-semi-space-size=8'

/** Pass bind explicitly so launch policy cannot change with installed-version defaults. */
export function knotportdLaunchCommand(
  host: RemoteHostPlatform,
  spec: KnotportdLaunchSpec,
  detach: KnotportdLaunchDetach = 'nohup',
  hostEnv: readonly KnotportdLaunchEnvEntry[] = []
): string {
  assertPosixHost(host)
  const dir = quotePosixShell(spec.remoteInstallDir)
  // Relative artifact paths reduce command size; every use follows the same-shell cd.
  const readiness = quotePosixShell(KNOTPORTD_READINESS_FILENAME)
  const log = quotePosixShell(KNOTPORTD_LOG_FILENAME)
  // PID writes run outside nohup’s backgrounded cd; reuse one absolute path to stay within command budgets.
  const pidFile = '"$knotportd_pid"'
  // Liveness matches runtime argv against the absolute entry or standalone binary path.
  const entry = quotePosixShell(
    joinRemotePath(host, spec.remoteInstallDir, KNOTPORTD_LAUNCHER_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(host, spec.remoteInstallDir, KNOTPORTD_STANDALONE_POSIX_EXECUTABLE)
  )
  const baseDir = remoteDirname(spec.remoteInstallDir, host)
  // Tighten only the managed root, never an unrelated custom-slot parent.
  const privateDirs = [
    ...(remoteBasename(baseDir, host) === RELAY_REMOTE_DIR ? [baseDir] : []),
    spec.remoteInstallDir
  ]
  // Capture in the launching shell; detached subshell variables do not return here.
  const recordSession = detach === 'nohup' && recordsKnotportdLaunchSshSession(host)
  const launchEnv = [
    `KNOTPORT_VERSION=${quotePosixShell(spec.fullVersion)}`,
    `KNOTPORT_USER_DATA=${quotePosixShell(spec.userDataDir)}`,
    ...knotportdManagedLaunchEnv(spec).map(([name, value]) => `${name}=${quotePosixShell(value)}`)
  ]
  return [
    `knotportd_pid=${quotePosixShell(joinRemotePath(host, spec.remoteInstallDir, KNOTPORTD_PID_FILENAME))};`,
    // Record the launching machine before detaching; absent boot identity leaves it unverified.
    `{ ${KNOTPORTD_LAUNCH_MACHINE_COMMAND};}>"$knotportd_pid${KNOTPORTD_PID_MACHINE_FILENAME.slice(KNOTPORTD_PID_FILENAME.length)}" 2>/dev/null;`,
    ...(recordSession ? [captureKnotportdLaunchSshSessionCommand()] : []),
    // Preserve login umask for daemon children creating user files.
    'knotportd_login_umask=$(umask);',
    // Pairing-token artifacts need umask 077 from creation; semicolon also covers the external PID write.
    'umask 077;',
    // A failed write must not leave the previous run's PID to be judged instead (#51014). Not in the
    // && chain: nohup backgrounds that whole chain, where this would race the PID write below.
    `rm -f ${pidFile};`,
    // Tighten existing artifacts best-effort; umask cannot repair their modes.
    `{ chmod 700 ${privateDirs.map(quotePosixShell).join(' ')} 2>/dev/null || :; } &&`,
    `cd ${dir} &&`,
    `${selectKnotportdSlotRuntimeCommand(host, spec.remoteInstallDir, spec.nodePath)} &&`,
    `if [ -x ${standalone} ]; then knotportd_launch_entry=; knotportd_launch_v8_flags=; else knotportd_launch_entry=${entry}; knotportd_launch_v8_flags=${quotePosixShell(KNOTPORTD_RUNTIME_V8_FLAGS)}; fi &&`,
    // Truncate so relaunch cannot activate on the previous process’s readiness.
    `: > ${readiness} &&`,
    // Required: truncating redirects retain old file modes.
    `chmod 600 ${readiness} &&`,
    `{ chmod 600 ${pidFile} ${log} 2>/dev/null || :; } &&`,
    `rm -f ${quotePosixShell(KNOTPORTD_STOP_REQUEST_FILENAME)} &&`,
    ...(detach === 'setsid'
      ? setsidLaunchTail(spec, readiness, log, pidFile, launchEnv, hostEnv)
      : [
          // Open redirects under 077 before restoring daemon login umask.
          '{ umask "$knotportd_login_umask" && unset BUN_BE_BUN BUN_OPTIONS &&',
          ...launchEnv,
          // exec keeps $! equal to runtime PID; in-place launcher loading also preserves older clients’ argv checks.
          'exec nohup "$knotportd_runtime" $knotportd_runtime_flags $knotportd_launch_v8_flags ${knotportd_launch_entry:+"$knotportd_launch_entry"}',
          `--json --bind ${quotePosixShell(spec.bindHost)} --port ${String(spec.port)};`,
          `} > ${readiness} 2>> ${log} < /dev/null &`,
          `${writeKnotportdPidAtomicallyCommand('$!', '$knotportd_pid')} &&`,
          ...(recordSession
            ? [`${writeKnotportdLaunchSshSessionCommand(host, spec.userDataDir)} &&`]
            : []),
          `cat ${pidFile}`
        ])
  ].join(' ')
}

/** setsid -f exits its parent, so the exec child records $$; BusyBox uses background setsid without -f. */
function setsidLaunchTail(
  spec: KnotportdLaunchSpec,
  readiness: string,
  log: string,
  pidFile: string,
  launchEnv: readonly string[],
  hostEnv: readonly KnotportdLaunchEnvEntry[]
): string[] {
  return [
    ...launchEnv,
    // Only WSL setsid launches receive this marker.
    `${KNOTPORTD_WSL_HOST_ENV}=1`,
    ...hostEnv.map(launchEnvAssignment),
    'sh -c \'knotportd_detach() { if setsid -f true >/dev/null 2>&1; then setsid -f "$@"; ' +
      'else setsid "$@" & fi; }; knotportd_detach "$@"\' knotportd-detach',
    `sh -c '${writeKnotportdPidAtomicallyCommand('$$', '$1')} && umask "$2" && shift 2 && unset BUN_BE_BUN BUN_OPTIONS && exec "$@"' knotportd-launch ${pidFile}`,
    '"$knotportd_login_umask"',
    '"$knotportd_runtime" $knotportd_runtime_flags $knotportd_launch_v8_flags ${knotportd_launch_entry:+"$knotportd_launch_entry"}',
    `--json --bind ${quotePosixShell(spec.bindHost)} --port ${String(spec.port)}`,
    `> ${readiness} 2>> ${log} < /dev/null &&`,
    `knotportd_wait=0; while [ ! -s ${pidFile} ] && [ "$knotportd_wait" -lt ${KNOTPORTD_SETSID_PID_WAIT_TRIES} ];`,
    'do sleep 0.05; knotportd_wait=$((knotportd_wait + 1)); done;',
    `cat ${pidFile}`
  ]
}

function launchEnvAssignment([name, value, mode]: KnotportdLaunchEnvEntry): string {
  if (mode !== 'keep-existing') {
    return `${assertEnvName(name)}=${quotePosixShell(value)}`
  }
  // Inside "${NAME:-default}" quotes are literal, so only quote-free defaults are expressible.
  if (!/^[A-Za-z0-9._=:,/-]+$/.test(value)) {
    throw new Error(`knotportd_launch_env_default_invalid:${name}`)
  }
  return `${assertEnvName(name)}="\${${name}:-${value}}"`
}

function assertEnvName(name: string): string {
  if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) {
    throw new Error(`knotportd_launch_env_name_invalid:${name}`)
  }
  return name
}

export function readKnotportdReadinessCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  assertPosixHost(host)
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, KNOTPORTD_READINESS_FILENAME)
  )
  return `head -c ${KNOTPORTD_READINESS_MAX_BYTES + 1} ${readiness} 2>/dev/null || true`
}

/** LIVE/DEAD/UNKNOWN distinguish proven state from missing/denied identity probes.
 * No PID or readiness file means NEVER_LAUNCHED, which also proves this slot has no process. */
export function knotportdLivenessProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  if (isWindowsRemoteHost(host)) {
    return knotportdWindowsSlotOpCommand(host, remoteInstallDir, 'liveness', [remoteInstallDir])
  }
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, KNOTPORTD_PID_FILENAME))
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, KNOTPORTD_READINESS_FILENAME)
  )
  const launcher = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, KNOTPORTD_LAUNCHER_FILENAME)
  )
  const server = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, KNOTPORTD_SERVER_ENTRY_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, KNOTPORTD_STANDALONE_POSIX_EXECUTABLE)
  )
  return [
    posixProcessAliveShellFunction({ refuseUnverifiable: true }),
    posixProcessArgsShellFunction(),
    // PID reuse needs argv identity; absent ps leaves conservative liveness checks to decide.
    `knotportd_launcher=${launcher}; knotportd_server=${server}; knotportd_standalone=${standalone};`,
    // The probe's own shell, or the shell wrapping it, carries the slot paths in its argv; after a
    // restart either can hold the old PID. A shell elsewhere may be an older launcher's live parent.
    // Match standalone server flag `--json` so BUN_BE_BUN child workers (detached daemon/CLI) never mimic server liveness.
    'knotportd_reused() { { [ "$1" = "$$" ] || [ "$1" = "$PPID" ]; } && return 0; ' +
      'args=$(knotportd_args "$1") && [ -n "$args" ] && ' +
      'case "$args" in *"$knotportd_launcher"* | *"$knotportd_server"* | *"$knotportd_standalone --json"*) return 1;; *) return 0;; esac; };',
    posixSlotProcessScanShellFunction(),
    `pid=$(cat ${pidFile} 2>/dev/null);`,
    'case "$pid" in',
    `"" ) if [ -e ${pidFile} ] || [ -e ${readiness} ]; then knotportd_unnamed; else echo ${KNOTPORTD_NEVER_LAUNCHED}; fi;;`,
    '*[!0-9]* ) knotportd_unnamed;;',
    '* ) if knotportd_reused "$pid"; then echo DEAD; elif knotportd_alive "$pid"; then echo LIVE; else echo DEAD; fi;;',
    'esac'
  ].join(' ')
}

export const KNOTPORTD_NEVER_LAUNCHED = 'NEVER_LAUNCHED'

export type KnotportdLiveness = 'LIVE' | 'DEAD' | 'UNKNOWN' | typeof KNOTPORTD_NEVER_LAUNCHED

export function parseKnotportdLiveness(output: string): KnotportdLiveness {
  const value = output.trim().split('\n').pop()?.trim()
  return value === 'LIVE' || value === 'DEAD' || value === KNOTPORTD_NEVER_LAUNCHED
    ? value
    : 'UNKNOWN'
}

/** Only DEAD/NEVER_LAUNCHED permit lifecycle changes; UNKNOWN proves nothing. */
export function knotportdLivenessProvenExited(liveness: KnotportdLiveness): boolean {
  return liveness === 'DEAD' || liveness === KNOTPORTD_NEVER_LAUNCHED
}

export function knotportdLivenessAnswerBlocksGc(output: string): boolean {
  return knotportdLivenessBlocksGc(parseKnotportdLiveness(output))
}

export function knotportdLivenessBlocksGc(liveness: KnotportdLiveness): boolean {
  return !knotportdLivenessProvenExited(liveness)
}

export type KnotportdReadinessParse =
  | { state: 'ready'; readiness: ServeReadiness }
  | { state: 'pending' }
  | { state: 'malformed'; reason: string }

/** Treat an unfinished last line as pending; polling can race a candidate stdout append. */
export function parseKnotportdReadinessOutput(raw: string): KnotportdReadinessParse {
  if (Buffer.byteLength(raw, 'utf8') > KNOTPORTD_READINESS_MAX_BYTES) {
    return { state: 'malformed', reason: 'readiness payload exceeds the 256 KiB limit' }
  }
  const lines = raw.split('\n')
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) {
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      // Only an unterminated last line can recover from a partial write.
      return index === lines.length - 1
        ? { state: 'pending' }
        : { state: 'malformed', reason: 'readiness line is not valid JSON' }
    }
    if (typeof parsed !== 'object' || parsed === null) {
      continue
    }
    const payload = parsed as { type?: unknown }
    if (payload.type !== 'knotport_server_ready') {
      return {
        state: 'malformed',
        reason: `expected a knotport_server_ready line, got type=${JSON.stringify(payload.type)}`
      }
    }
    return { state: 'ready', readiness: toServeReadiness(payload as Record<string, unknown>) }
  }
  return { state: 'pending' }
}

function toServeReadiness(payload: Record<string, unknown>): ServeReadiness {
  return {
    runtimeId: typeof payload.runtimeId === 'string' ? payload.runtimeId : '',
    boundEndpoint: typeof payload.boundEndpoint === 'string' ? payload.boundEndpoint : null,
    advertisedEndpoint:
      typeof payload.advertisedEndpoint === 'string' ? payload.advertisedEndpoint : null,
    managedWslCliReconciliation:
      payload.managedWslCliReconciliation === 'pending' ||
      payload.managedWslCliReconciliation === 'failed'
        ? payload.managedWslCliReconciliation
        : 'settled',
    pairing: payload.pairing as ServeReadiness['pairing'],
    ...(payload.health ? { health: payload.health as ServeReadiness['health'] } : {})
  }
}
