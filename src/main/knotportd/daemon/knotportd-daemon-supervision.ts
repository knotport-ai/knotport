// Detached terminal daemons must outlive knotportd; shutting them down here would kill terminals on restart.
import {
  disconnectDaemon,
  shutdownDaemon,
  daemonOwnsFreshPersistentPtys,
  readDaemonPidRecord
} from '../../daemon/providers/lifecycle/daemon-provider-state'
import { initDaemonPtyProvider } from '../../daemon/providers/lifecycle/daemon-provider-init'
import { resolveTerminalSpawnAdmissionMode } from '../../daemon/admission/terminal-spawn-admission-mode'
import { errorMessage } from '../../../shared/errors/error-message'
import {
  KnotportdTerminalsNotDurableError,
  takeKnotportdServeSupervision
} from '../serve-startup/knotportd-serve-supervision'

const WINDOWS_DAEMON_STARTUP_TIMEOUT_MS = 30_000

type KnotportdDaemonStartup =
  | { state: 'live'; pid: number | null }
  | { state: 'degraded'; reason: string }
  | { state: 'unavailable'; reason: string }

/** Serve without a daemon only when unsupervised; never claim terminal persistence without one. */
export async function startKnotportdDaemon(
  platform: NodeJS.Platform = process.platform
): Promise<KnotportdDaemonStartup> {
  // Taken before the daemon launches so neither it nor its terminals pass it on.
  const supervised = takeKnotportdServeSupervision()
  // Daemons must survive SSH logout; macOS GUI-session retirement would kill their terminals.
  const policy = {
    macosLoginSessionWatch: false,
    spawnAdmission: resolveTerminalSpawnAdmissionMode(),
    // First Windows execution of uploaded Node/conpty may exceed 10 seconds under antivirus.
    ...(platform === 'win32' ? { startupTimeoutMs: WINDOWS_DAEMON_STARTUP_TIMEOUT_MS } : {})
  }
  try {
    await initDaemonPtyProvider(undefined, policy).catch((error: unknown) => {
      // Retry a cold-start miss once: managed activation refuses daemonless candidates.
      console.warn(
        `[knotportd] The terminal daemon did not start (${errorMessage(error)}); retrying`
      )
      return initDaemonPtyProvider(undefined, policy)
    })
  } catch (error) {
    const reason = errorMessage(error)
    if (supervised) {
      throw new KnotportdTerminalsNotDurableError(reason)
    }
    console.error(
      `[knotportd] The terminal daemon did not start: ${reason}\n` +
        '[knotportd] Terminals will run in-process and WILL NOT survive a knotportd restart.'
    )
    return { state: 'unavailable', reason }
  }
  if (!daemonOwnsFreshPersistentPtys()) {
    const reason = 'daemon adopted in degraded mode; fresh terminals run on the local provider'
    console.warn(
      `[knotportd] ${reason}. Existing daemon sessions keep working, but new terminals will not ` +
        'survive a knotportd restart until the daemon is restarted.'
    )
    return { state: 'degraded', reason }
  }
  return { state: 'live', pid: readDaemonPidRecord()?.pid ?? null }
}

/** Disconnect only by default; desktop shells that own the daemon opt into full shutdown. */
export async function stopKnotportdDaemon(): Promise<void> {
  if (process.env.KNOTPORT_SHUTDOWN_DAEMON_ON_EXIT === '1') {
    await shutdownDaemon()
    return
  }
  await disconnectDaemon()
}
