import { KNOTPORTD_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-profile-preflight'
import {
  knotportdLaunchCommand,
  parseKnotportdReadinessOutput,
  type KnotportdLaunchSpec,
  type KnotportdReadinessParse
} from './knotportd-remote-launch'
import {
  hasWindowsKnotportdLaunchReport,
  readWindowsKnotportdLaunchReport,
  readWindowsKnotportdSlotRuntime,
  readWindowsKnotportdSlotEntry,
  windowsKnotportdLaunchCommand,
  windowsKnotportdLaunchRuntimeCommand
} from './knotportd-remote-launch-windows'
import {
  KNOTPORTD_READINESS_WAIT_MAX_SECONDS,
  knotportdLaunchExitedDuringWait,
  knotportdReadinessWaitCommand,
  parseKnotportdReadinessWaitOutput
} from './knotportd-remote-readiness-wait'
import type { KnotportdHostTransport } from './knotportd-host-transport'
import { errorMessage } from '../../../shared/errors/error-message'
import {
  execCommand,
  isSshCommandExitError,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import {
  currentKnotportdFence,
  isKnotportdFenceLost,
  KnotportdFenceLostError,
  posixKnotportdFenceGuard
} from '../activation/knotportd-activation-fence-scope'
import { knotportdWindowsHomeOpCommand } from './knotportd-remote-windows-node'
import { KNOTPORTD_WINDOWS_FENCE_ARG } from '../host-state/knotportd-windows-host-fence-ops'
import {
  isWindowsRemoteHost,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

// Pause even after early host answers to avoid a tight retry loop.
const READINESS_RETRY_PAUSE_MS = 1_000

export type KnotportdRemoteExecTarget = {
  conn: KnotportdHostTransport
  host: RemoteHostPlatform
  signal?: AbortSignal
  /** Locates the runtime store for host-record scripts; required on Windows, unused elsewhere. */
  remoteHome?: string
}

/** A held activation fence must still name this run before any host step. */
export async function execKnotportdRemote(
  target: KnotportdRemoteExecTarget,
  command: string,
  signal = target.signal,
  beforeDispatch?: () => void
): Promise<string> {
  const fence = currentKnotportdFence()
  const run = (line: string): Promise<string> =>
    execCommand(target.conn, line, {
      wrapCommand: target.host.commandDialect !== 'powershell',
      signal
    })
  try {
    if (!fence) {
      beforeDispatch?.()
      return await run(command)
    }
    if (!isWindowsRemoteHost(target.host)) {
      beforeDispatch?.()
      return await run(`${posixKnotportdFenceGuard(fence)} ${command}`)
    }
    // Host ops check ownership internally; other commands need a preceding check.
    if (!command.includes(KNOTPORTD_WINDOWS_FENCE_ARG) && target.remoteHome) {
      await run(knotportdWindowsHomeOpCommand(target.host, target.remoteHome, 'fence-check', []))
    }
    beforeDispatch?.()
    return await run(command)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    throw isKnotportdFenceLost(error) ? new KnotportdFenceLostError() : error
  }
}

/** Only confirmed failures use fallback; unconfirmed failures and lost fences propagate. */
export function execKnotportdRemoteOr(
  target: KnotportdRemoteExecTarget,
  command: string,
  fallback = ''
): Promise<string> {
  return execKnotportdRemote(target, command).catch((error: unknown) => {
    if (isUnconfirmedSshCommandTermination(error) || error instanceof KnotportdFenceLostError) {
      throw error
    }
    return fallback
  })
}

/** Recovery paths must finish even when the request that started them was cancelled. */
export function withoutAbortSignal<T extends { signal?: AbortSignal }>(
  options: T
): Omit<T, 'signal'> {
  const { signal: _signal, ...rest } = options
  return rest
}

export async function launchKnotportdAndAwaitReadiness(
  target: KnotportdRemoteExecTarget & {
    readinessTimeoutMs?: number
    sleep?: (ms: number) => Promise<void>
  },
  spec: KnotportdLaunchSpec
): Promise<KnotportdReadinessParse> {
  if (isWindowsRemoteHost(target.host)) {
    const slotAnswer = await execKnotportdRemote(
      target,
      windowsKnotportdLaunchRuntimeCommand(target.host, spec.remoteInstallDir)
    )
    const slotRuntime = readWindowsKnotportdSlotRuntime(slotAnswer)
    const slotEntry = readWindowsKnotportdSlotEntry(slotAnswer, target.host, spec.remoteInstallDir)
    readWindowsKnotportdLaunchReport(
      await windowsLaunchReportOutput(
        target,
        windowsKnotportdLaunchCommand(target.host, spec, slotRuntime, slotEntry)
      )
    )
  } else {
    await execKnotportdRemote(
      target,
      knotportdLaunchCommand(
        target.host,
        spec,
        target.conn.knotportdLaunchDetach ?? 'nohup',
        (await target.conn.knotportdLaunchEnv?.({ fullVersion: spec.fullVersion })) ?? []
      )
    )
  }
  const deadline =
    Date.now() + (target.readinessTimeoutMs ?? KNOTPORTD_STARTUP_READINESS_TIMEOUT_MS)
  const sleep = target.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  let last = parseKnotportdReadinessOutput('')
  let lastWaitError: unknown
  // Always read once, even if client scheduling outlasted the deadline.
  for (let first = true; first || Date.now() < deadline; first = false) {
    target.signal?.throwIfAborted()
    const waitSeconds = Math.min(
      KNOTPORTD_READINESS_WAIT_MAX_SECONDS,
      Math.ceil((deadline - Date.now()) / 1000)
    )
    let output: string
    try {
      output = await execKnotportdRemote(
        target,
        knotportdReadinessWaitCommand(target.host, spec.remoteInstallDir, waitSeconds)
      )
    } catch (error) {
      if (
        (error instanceof Error && error.name === 'AbortError') ||
        isUnconfirmedSshCommandTermination(error) ||
        error instanceof KnotportdFenceLostError
      ) {
        throw error
      }
      // Failed reads do not prove launch failure; stopping here could kill a healthy candidate.
      lastWaitError = error
      console.warn(`[knotportd] readiness wait failed; retrying: ${errorMessage(error)}`)
      await sleep(READINESS_RETRY_PAUSE_MS)
      continue
    }
    target.signal?.throwIfAborted()
    lastWaitError = undefined
    last = parseKnotportdReadinessWaitOutput(target.host, output)
    // An exited launch answers as the deadline would, so callers attach the same log tail.
    if (last.state !== 'pending' || knotportdLaunchExitedDuringWait(target.host, output)) {
      return last
    }
    await sleep(READINESS_RETRY_PAUSE_MS)
  }
  if (lastWaitError !== undefined) {
    throw lastWaitError
  }
  return last
}

/** The launcher writes its report before exiting nonzero, so a failed launch still names its cause. */
async function windowsLaunchReportOutput(
  target: KnotportdRemoteExecTarget,
  command: string
): Promise<string> {
  try {
    return await execKnotportdRemote(target, command)
  } catch (error) {
    // Without a report the command error carries the better diagnostic.
    if (isSshCommandExitError(error) && hasWindowsKnotportdLaunchReport(error.stdout)) {
      return error.stdout
    }
    throw error
  }
}
