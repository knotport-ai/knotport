/** macOS pins Local Network attribution at spawn: SSH-launched terminals can lose LAN access after sshd-session exits (#25934; Apple TN3179). Record the nearest session plus start time and matching slot PID; preserve earlier attribution while a live terminal daemon survives knotportd restarts. */
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { KNOTPORTD_PID_FILENAME } from './knotportd-remote-host-support'

export const KNOTPORTD_LAUNCH_SSH_SESSION_FILENAME = '.knotportd-launch-ssh-session'

const LOCAL_NETWORK_PRIVACY_MAJOR = 15
// Bounds the ancestor walk; real chains are a few processes deep.
const MAX_ANCESTOR_DEPTH = 32

export function recordsKnotportdLaunchSshSession(host: RemoteHostPlatform): boolean {
  return host.os === 'darwin'
}

/** Choose the nearest sshd ancestor, which exits with this session; a listener farther up would remain alive. */
export function knotportdSshSessionAncestorShellFunction(): string {
  return (
    'knotportd_ssh_session() { knotportd_sp=$1; knotportd_si=0; ' +
    `while [ "$knotportd_si" -lt ${MAX_ANCESTOR_DEPTH} ]; do ` +
    'case "$knotportd_sp" in "" | *[!0-9]* | 0 | 1) return 1;; esac; ' +
    'knotportd_sc=$(ps -o comm= -p "$knotportd_sp" 2>/dev/null) || return 1; ' +
    'case "${knotportd_sc##*/}" in sshd*) ' +
    'knotportd_ss=$(ps -o lstart= -p "$knotportd_sp" 2>/dev/null) || return 1; ' +
    // Why unquoted: normalizes lstart's padding so a later read compares equal.
    'echo "$knotportd_sp" $knotportd_ss; return 0;; esac; ' +
    'knotportd_sp=$(ps -o ppid= -p "$knotportd_sp" 2>/dev/null | tr -d " "); ' +
    'knotportd_si=$((knotportd_si + 1)); done; return 1; };'
  )
}

/** Capture before detach without failing launch. */
export function captureKnotportdLaunchSshSessionCommand(): string {
  return (
    `${knotportdSshSessionAncestorShellFunction()} ` +
    'knotportd_session=$(knotportd_ssh_session "$$" 2>/dev/null) || knotportd_session=;'
  )
}

function recordPath(host: RemoteHostPlatform, userDataDir: string): string {
  return quotePosixShell(joinRemotePath(host, userDataDir, KNOTPORTD_LAUNCH_SSH_SESSION_FILENAME))
}

/** Return 0 for this root's live daemon, 1 for absence, 2 for unreadable argv; PID files alone may name recycled processes. */
function liveDaemonShellFunction(host: RemoteHostPlatform, userDataDir: string): string {
  const daemonDir = quotePosixShell(joinRemotePath(host, userDataDir, 'daemon'))
  return (
    `knotportd_daemon_live() { knotportd_ddir=${daemonDir}; for knotportd_df in "$knotportd_ddir"/daemon-v*.pid; do ` +
    '[ -f "$knotportd_df" ] || continue; ' +
    'knotportd_dp=$(sed -n \'s/.*"pid":\\([0-9][0-9]*\\).*/\\1/p\' "$knotportd_df" | head -n 1); ' +
    '[ -n "$knotportd_dp" ] || continue; ' +
    'kill -0 "$knotportd_dp" 2>/dev/null || continue; ' +
    'knotportd_da=$(ps -o args= -p "$knotportd_dp" 2>/dev/null); [ -n "$knotportd_da" ] || return 2; ' +
    'case "$knotportd_da" in *daemon-entry*"$knotportd_ddir"* | *"$knotportd_ddir"*daemon-entry*) return 0;; esac; ' +
    'done; return 1; };'
  )
}

/** After recording $!, preserve the live daemon's earlier session; otherwise record this launch's session. */
export function writeKnotportdLaunchSshSessionCommand(
  host: RemoteHostPlatform,
  userDataDir: string
): string {
  const file = recordPath(host, userDataDir)
  return (
    // First-deploy detach may run before knotportd creates its data root.
    `{ knotportd_bg=$!; ( umask 077; mkdir -p ${quotePosixShell(userDataDir)} ); ` +
    `${liveDaemonShellFunction(host, userDataDir)} ` +
    'knotportd_daemon_live; knotportd_dl=$?; ' +
    'if [ "$knotportd_dl" = 0 ]; then ' +
    `knotportd_prev=$(cat ${file}); rm -f ${file}; set -- $knotportd_prev; ` +
    `[ "$#" -lt 3 ] || { shift; ( umask 077; echo "$knotportd_bg" "$@" > ${file} ); }; ` +
    // Unreadable daemon identity leaves attribution unknown, never assigned to this launch.
    `elif [ "$knotportd_dl" = 2 ]; then rm -f ${file}; ` +
    `else rm -f ${file}; [ -z "$knotportd_session" ] || ` +
    `( umask 077; echo "$knotportd_bg" $knotportd_session > ${file} ); fi; :; } 2>/dev/null`
  )
}

export function knotportdLaunchSshSessionProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  userDataDir: string
): string {
  const file = recordPath(host, userDataDir)
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, KNOTPORTD_PID_FILENAME))
  return [
    'knotportd_mac=$(sw_vers -productVersion 2>/dev/null) || { echo NOT_APPLICABLE; exit 0; };',
    'knotportd_major=${knotportd_mac%%.*};',
    'case "$knotportd_major" in "" | *[!0-9]*) echo UNVERIFIABLE; exit 0;; esac;',
    `[ "$knotportd_major" -ge ${LOCAL_NETWORK_PRIVACY_MAJOR} ] || { echo NOT_APPLICABLE; exit 0; };`,
    `knotportd_rec=$(cat ${file} 2>/dev/null) || { echo NOT_RECORDED; exit 0; };`,
    `knotportd_pid=$(cat ${pidFile} 2>/dev/null);`,
    'set -- $knotportd_rec;',
    'case "$1:$2" in *[!0-9:]* | :* | *:) echo NOT_RECORDED; exit 0;; esac;',
    '[ "$1" = "$knotportd_pid" ] || { echo NOT_RECORDED; exit 0; };',
    'knotportd_sshd=$2; shift 2; knotportd_want=$*;',
    // A ps that can't list this shell can't prove another process absent.
    'ps -o pid= -p "$$" >/dev/null 2>&1 || { echo UNVERIFIABLE; exit 0; };',
    'knotportd_now=$(ps -o lstart= -p "$knotportd_sshd" 2>/dev/null); knotportd_now=$(echo $knotportd_now);',
    // A reused PID with another start time is a different process: the session is gone.
    'if [ -z "$knotportd_now" ] || [ "$knotportd_now" != "$knotportd_want" ]; then echo EXITED; else echo LIVE; fi'
  ].join(' ')
}

/** `not-recorded` covers older launches and clients: the condition is unknown, never assumed. */
export type KnotportdLaunchSshSession =
  | 'live'
  | 'exited'
  | 'unverifiable'
  | 'not-recorded'
  | 'not-applicable'

export function parseKnotportdLaunchSshSession(output: string): KnotportdLaunchSshSession {
  switch (output.trim().split('\n').pop()?.trim() ?? '') {
    case 'LIVE':
      return 'live'
    case 'EXITED':
      return 'exited'
    case 'NOT_RECORDED':
      return 'not-recorded'
    case 'NOT_APPLICABLE':
      return 'not-applicable'
    default:
      return 'unverifiable'
  }
}
