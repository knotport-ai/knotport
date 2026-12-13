import { closeEnvironmentStore } from '../../../shared/remote-runtime/host-store/runtime-environment-store-worker-client'
import { worktreeRemovalLifetime } from '../../workspaces/removal/worktree-removal-lifetime'
import { setRuntimeBrowserCommandsFactory } from '../../runtime/browser/installation/runtime-browser-commands-factory'
import { markHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import {
  isManagedDesktopBrowserBridgeHostEnv,
  setDesktopBrowserBridgeHostEnabled
} from '../../runtime/desktop-browser-bridge/desktop-browser-bridge-registry'
import { startKnotportdBrowserProvider } from '../browser-providers/knotportd-browser-startup'
import { BackendServiceLifetime } from '../../backend/service-composition'
import type { BackendServiceCleanup } from '../../backend/service-composition'
import type { KnotportdManagedStopInstance } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import { acquireKnotportdInstanceLock } from '../instance-lock/knotportd-instance-lock'
import {
  markKnotportdRunFailed,
  knotportdRunFailed,
  recordKnotportdPreviousUnexpectedExit
} from './knotportd-unexpected-exit'
import { KNOTPORTD_BUNDLED_LAUNCHER_ENV } from '../runtime-launch/knotportd-bundled-runtime'
import {
  knotportdCandidateUncommitted,
  knotportdSupervisorOwnsLifetime
} from './knotportd-supervisor-channel'
import { admitKnotportdToProfile } from './knotportd-candidate-profile-admission'
import { resolveKnotportdExitCode } from '../serve-startup/knotportd-exit-code'
import { SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE } from '../../../shared/app-lifecycle/launch/single-instance-exit-code'
import { recordAgentSessionRuntimeEnd } from '../../runtime/agent-session/records/agent-session-runtime-end-record'

import {
  KNOTPORTD_MANAGED_STOP_PREPARE_DEADLINE_MS,
  KNOTPORTD_SHUTDOWN_DEADLINE_MS
} from './managed-stop/knotportd-stop-deadlines'
import { runBoundedKnotportdStopPrepare } from './managed-stop/knotportd-bounded-stop-prepare'
import { holdKnotportdTerminalAdmissionUntilExit } from './managed-stop/knotportd-stop-terminal-admission'
import { acquireProfileStateRuntimeAdmission } from '../../persistence/profile-state/access/profile-state-access'

const bundledLauncherChannel = process.env[KNOTPORTD_BUNDLED_LAUNCHER_ENV] === '1'
delete process.env[KNOTPORTD_BUNDLED_LAUNCHER_ENV]

function createIdempotentKnotportdCleanup(cleanup: () => Promise<void>): () => Promise<void> {
  let completion: Promise<void> | null = null
  return () => {
    completion ??= Promise.resolve().then(cleanup)
    return completion
  }
}

export type KnotportdShutdownBeforeStop = {
  run: (signal: AbortSignal) => Promise<void>
  deadlineMs?: number
}

/** Return whether this caller owns the stop; fatal faults supply a nonzero completed-stop code. */
export type KnotportdShutdownTrigger = (
  reason: string,
  onFailed?: () => void,
  stoppedExitCode?: number,
  beforeStop?: KnotportdShutdownBeforeStop
) => boolean

let installedShutdown: KnotportdShutdownTrigger | null = null

/** Deduplicate launcher/child signals into one bounded stop; onFailed retracts clean-stop records. */
export function installKnotportdShutdownSignals(
  stop: () => Promise<void>,
  deadlineMs = KNOTPORTD_SHUTDOWN_DEADLINE_MS,
  options?: { exit?: (code: number) => void }
): KnotportdShutdownTrigger {
  const exit = options?.exit ?? ((code: number) => process.exit(code))
  let stopping = false
  let exitCode = 0
  let failed = false
  let retractClean: (() => void) | undefined
  const markFailed = (): void => {
    if (!failed) {
      failed = true
      retractClean?.()
    }
  }
  const shutdown: KnotportdShutdownTrigger = (
    signal,
    onFailed,
    stoppedExitCode = 0,
    beforeStop
  ) => {
    // Yielding a lost lock is not a crash; the successor owns the lock now.
    if (stoppedExitCode !== 0 && stoppedExitCode !== SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE) {
      markKnotportdRunFailed()
    }
    if (stopping) {
      // Fatal faults must escalate an in-progress clean stop to failure.
      if (stoppedExitCode !== 0 && exitCode === 0) {
        exitCode = stoppedExitCode
        onFailed?.()
        markFailed()
      }
      return false
    }
    stopping = true
    markHostShuttingDown()
    void worktreeRemovalLifetime.close().catch(() => {})
    holdKnotportdTerminalAdmissionUntilExit()
    exitCode = stoppedExitCode
    retractClean = onFailed
    const prepareBudgetMs = beforeStop
      ? Math.max(0, beforeStop.deadlineMs ?? KNOTPORTD_MANAGED_STOP_PREPARE_DEADLINE_MS)
      : 0
    const totalDeadlineMs = deadlineMs + prepareBudgetMs
    const prepareController = beforeStop ? new AbortController() : null
    let exited = false
    let stopDeadlineTimer: ReturnType<typeof setTimeout> | undefined
    const clearDeadlines = (): void => {
      clearTimeout(deadlineTimer)
      if (stopDeadlineTimer) {
        clearTimeout(stopDeadlineTimer)
      }
    }
    const finishExit = (code: number): void => {
      if (exited) {
        return
      }
      exited = true
      clearDeadlines()
      exit(code)
    }
    const expire = (exceededMs: number): void => {
      prepareController?.abort()
      console.error(`knotportd: shutdown after ${signal} exceeded ${exceededMs}ms — exiting`)
      markFailed()
      finishExit(1)
    }
    const deadlineTimer = setTimeout(() => expire(totalDeadlineMs), totalDeadlineMs)
    const run = async (): Promise<void> => {
      if (beforeStop && prepareController) {
        await runBoundedKnotportdStopPrepare(
          beforeStop.run,
          prepareBudgetMs,
          `knotportd: managed stop preparation after ${signal} exceeded ${prepareBudgetMs}ms — continuing shutdown`,
          prepareController
        )
        if (exited) {
          return
        }
        // Enforce the shutdown budget from entry into stop() even when preparation finishes early.
        stopDeadlineTimer = setTimeout(() => expire(deadlineMs), deadlineMs)
      }
      await stop()
    }
    run()
      .then(() => {
        finishExit(exitCode)
      })
      .catch((error) => {
        console.error(`knotportd: shutdown after ${signal} failed:`, error)
        markFailed()
        finishExit(resolveKnotportdExitCode(error))
      })
    return true
  }
  installedShutdown = shutdown
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  // Survive terminal hangups; INT/TERM request graceful shutdown.
  if (process.platform !== 'win32') {
    process.on('SIGHUP', () => {})
  }
  const launcherOwnsLifetime = bundledLauncherChannel || knotportdSupervisorOwnsLifetime()
  if (launcherOwnsLifetime && typeof process.send === 'function') {
    process.once('disconnect', () => shutdown('launcher disconnect'))
    if (!process.connected) {
      shutdown('launcher disconnect')
    }
  }
  if (process.env.KNOTPORT_EXIT_ON_STDIN_EOF === '1') {
    process.stdin.once('end', () => shutdown('parent stdin EOF'))
    process.stdin.once('close', () => shutdown('parent stdin close'))
    process.stdin.resume()
  }
  return shutdown
}

/** Relayed chats are handed back to the daemon, which keeps them; the daemon disconnect runs after. */
export async function stopKnotportdStructuredAgentSessions(): Promise<void> {
  const { stopHostStructuredAgentSessionsWithRelayHandback } =
    await import('../../provider-relay/host-daemon-provider-relay-route')
  await stopHostStructuredAgentSessionsWithRelayHandback()
}

export async function startKnotportdWithLifecycle<T extends object>(
  start: (registerRuntimeCleanup: (cleanup: BackendServiceCleanup) => void) => Promise<T>,
  cleanupHost: (runtimeCleanupSucceeded: boolean) => Promise<void>,
  checkpoint: () => Promise<void> = async () => {}
): Promise<T & { stop(): Promise<void> }> {
  const runtime = new BackendServiceLifetime()
  const cleanup = createIdempotentKnotportdCleanup(async () => {
    // Stamp quit before awaiting teardown so dying chat agents read as restart rather than crash.
    recordAgentSessionRuntimeEnd('quit')
    // Startup failures reach cleanup without shutdown admission while RPC may already be serving.
    markHostShuttingDown()
    void worktreeRemovalLifetime.close().catch(() => {})
    let checkpointError: unknown
    const checkpointing = Promise.resolve()
      .then(checkpoint)
      .catch((error: unknown) => {
        checkpointError = error
      })
    let runtimeCleanupSucceeded = false
    try {
      await runtime.stop()
      await checkpointing
      if (checkpointError) {
        throw checkpointError
      }
      runtimeCleanupSucceeded = true
    } finally {
      await checkpointing
      try {
        await closeEnvironmentStore()
      } finally {
        await cleanupHost(runtimeCleanupSucceeded)
      }
    }
  })
  try {
    const handle = await start((nextCleanup) => runtime.add(nextCleanup))
    return { ...handle, stop: cleanup }
  } catch (error) {
    try {
      await cleanup()
    } catch (cleanupError) {
      // Preserve the startup fault while recording cleanup failures.
      console.error('[knotportd] startup cleanup failed:', cleanupError)
    }
    throw error
  }
}

/** Keep profile admission/lock until all runtime writers stop. */
export async function startKnotportdWithHost<T extends object>(
  userDataPath: string,
  start: (registerCleanup: (cleanup: BackendServiceCleanup) => void) => Promise<T>,
  runQuitHandlers: () => void | Promise<void>,
  checkpoint: () => Promise<void> = async () => {}
): Promise<T & { stop(): Promise<void>; instance: KnotportdManagedStopInstance }> {
  const instanceLock = acquireKnotportdInstanceLock(userDataPath, {
    // Yield the data root to the process that took its lock; supervisors stand by on this code.
    onExclusivityLost: () => {
      console.error('[knotportd] Stopping so only one runtime writes this data root.')
      installedShutdown?.(
        'instance lock lost',
        undefined,
        SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE
      )
    }
  })
  const previous = instanceLock.previousUnexpectedExit
  recordKnotportdPreviousUnexpectedExit(previous)
  if (previous) {
    console.error(
      `[knotportd] the previous run (pid ${previous.pid}, ${previous.version}) exited without stopping cleanly`
    )
  }
  const { pid, startedAtMs, nonce } = instanceLock.record
  const instance = { pid, startedAtMs, nonce, lockPath: instanceLock.path }
  let admission: ReturnType<typeof acquireProfileStateRuntimeAdmission> | undefined
  let browserProvider: ReturnType<typeof startKnotportdBrowserProvider> | undefined
  return startKnotportdWithLifecycle(
    async (registerCleanup) => {
      admission = await admitKnotportdToProfile(() =>
        acquireProfileStateRuntimeAdmission(userDataPath)
      )
      // Browser authorization UI must not block RPC readiness.
      browserProvider = startKnotportdBrowserProvider({ userDataPath })
      // Only managed SSH hosts have opted-in desktop bridges; WSL and user-started hosts route to paired page hosts.
      setDesktopBrowserBridgeHostEnabled(isManagedDesktopBrowserBridgeHostEnv())
      return { ...(await start(registerCleanup)), instance }
    },
    async (runtimeCleanupSucceeded) => {
      // Failed cleanup retains both ownership fences until process exit.
      const host = new BackendServiceLifetime(() => {
        // An uncommitted candidate leaves its lock behind: still naming it, the lock proves no later owner.
        if (runtimeCleanupSucceeded && !knotportdRunFailed() && !knotportdCandidateUncommitted()) {
          instanceLock.release()
        }
      })
      host.add(({ failed }) => {
        if (runtimeCleanupSucceeded && !failed) {
          admission?.release()
        }
      })
      host.add(() => runQuitHandlers())
      host.add(() => setRuntimeBrowserCommandsFactory(null))
      host.add(() => setDesktopBrowserBridgeHostEnabled(false))
      host.add(() => browserProvider?.stop())
      await host.stop()
    },
    checkpoint
  )
}
