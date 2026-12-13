/**
 * WSL reads an active slot's liveness, readiness and pid in one guest command; SSH keeps
 * `probeActiveKnotportdReadiness`'s separate reads. The answers are judged exactly as those are.
 */
import type { KnotportdHostTarget } from '../../managed-server/install/knotportd-host-transport'
import type { KnotportdRemoteContext } from '../../managed-server/install/knotportd-remote-context'
import { knotportdLivenessProbeCommand } from '../../managed-server/install/knotportd-remote-launch'
import { readKnotportdReadinessNowCommand } from '../../managed-server/install/knotportd-remote-readiness-wait'
import { execKnotportdRemote } from '../../managed-server/install/knotportd-remote-runtime-control'
import { KNOTPORTD_PID_FILENAME } from '../../managed-server/install/knotportd-remote-host-support'
import { managedKnotportdInstallDir } from '../../managed-server/lifecycle/knotportd-managed-runtime-context'
import {
  activeKnotportdReadinessFromOutput,
  assertActiveKnotportdLive,
  KnotportdActiveReadinessError
} from '../../managed-server/activation/knotportd-active-readiness'
import { computeLocalKnotportdBuildHash } from '../../managed-server/install/knotportd-local-build-hash'
import type { ServeReadiness } from '../../server/serve-readiness'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { KNOTPORTD_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/knotportd-server-launch-env'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'

const SECTION_END = '__KNOTPORT_WSL_ACTIVE_PROBE_END__'
const WSL_HOST_LAUNCH = '__KNOTPORT_WSL_HOST_LAUNCH__'
const OTHER_LAUNCH = '__KNOTPORT_OTHER_LAUNCH__'

/**
 * How the serving knotportd was started: by a WSL host (it carries the marker), some other way
 * (usually an SSH host pointed at the distro, #43632), or unknown when its environment is unreadable.
 */
export type WslKnotportdLaunchMode = 'wsl-host' | 'other' | 'unknown'

type WslContext = KnotportdRemoteContext<KnotportdHostTarget>

function pidFile(context: WslContext, fullVersion: string): string {
  return quotePosixShell(
    joinRemotePath(
      context.host,
      managedKnotportdInstallDir(context, fullVersion),
      KNOTPORTD_PID_FILENAME
    )
  )
}

function pidCommand(context: WslContext, fullVersion: string): string {
  return `cat ${pidFile(context, fullVersion)} 2>/dev/null || true`
}

/**
 * The readiness file says nothing of the launch, so read the process's own environment. An
 * unreadable or empty one (another user's process, a kernel thread) prints nothing: unknown.
 */
function launchModeCommand(context: WslContext, fullVersion: string): string {
  return (
    `knotportd_lp=$(cat ${pidFile(context, fullVersion)} 2>/dev/null); case "$knotportd_lp" in "" | *[!0-9]*) ;; ` +
    `*) knotportd_le=$(tr '\\0' '\\n' 2>/dev/null < "/proc/$knotportd_lp/environ"); ` +
    `if [ -n "$knotportd_le" ]; then if printf '%s\\n' "$knotportd_le" | ` +
    `grep -qx ${quotePosixShell(`${KNOTPORTD_WSL_HOST_ENV}=1`)}; then echo ${WSL_HOST_LAUNCH}; ` +
    `else echo ${OTHER_LAUNCH}; fi; fi;; esac`
  )
}

function parseLaunchMode(output: string): WslKnotportdLaunchMode {
  // A pid file without its newline runs the pid and the answer together.
  return output.includes(WSL_HOST_LAUNCH)
    ? 'wsl-host'
    : output.includes(OTHER_LAUNCH)
      ? 'other'
      : 'unknown'
}

function parsePid(output: string): number | null {
  const pid = Number.parseInt(output, 10)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

export async function readWslKnotportdPid(
  context: WslContext,
  fullVersion: string,
  signal?: AbortSignal
): Promise<number | null> {
  return parsePid(
    await execCommand(context.connection, pidCommand(context, fullVersion), { signal })
  )
}

/** Each section ends with a marker on its own line; the newline before it is the probe's own. */
export function wslKnotportdActiveProbeCommand(context: WslContext, fullVersion: string): string {
  const installDir = managedKnotportdInstallDir(context, fullVersion)
  const end = `printf '\\n%s\\n' ${SECTION_END}`
  return [
    knotportdLivenessProbeCommand(context.host, installDir),
    end,
    readKnotportdReadinessNowCommand(context.host, installDir),
    end,
    pidCommand(context, fullVersion),
    // Same section as the pid: parsePid reads only its first number.
    launchModeCommand(context, fullVersion)
  ].join('\n')
}

export async function probeWslActiveKnotportd(
  context: WslContext,
  localKnotportdDir: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<{ readiness: ServeReadiness; pid: number | null; launch: WslKnotportdLaunchMode }> {
  const output = await execKnotportdRemote(
    { conn: context.connection, host: context.host, signal },
    wslKnotportdActiveProbeCommand(context, fullVersion)
  )
  const sections = output.split(`\n${SECTION_END}\n`)
  if (sections.length !== 3) {
    throw new KnotportdActiveReadinessError(
      'unverifiable',
      `knotportd ${fullVersion} process state is unverifiable.`
    )
  }
  const [liveness = '', readiness = '', pid = ''] = sections
  const expectation = { buildHash: computeLocalKnotportdBuildHash(localKnotportdDir), fullVersion }
  assertActiveKnotportdLive(liveness, expectation)
  return {
    readiness: activeKnotportdReadinessFromOutput(context.host, readiness, expectation),
    pid: parsePid(pid),
    launch: parseLaunchMode(pid)
  }
}
