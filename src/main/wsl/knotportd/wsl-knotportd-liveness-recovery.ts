/** C4 recovery uses bounded relaunch backoff, then census before publishing terminal verdicts. Recovery is never a user action, so it needs a confirmed-running distro and never boots one (E9). */
import { KnotportdHostUnsupportedError } from '../../knotportd/diagnostics/knotportd-host-unavailable'
import {
  KnotportdManagedIdentityError,
  KnotportdManagedPairingRejectedError
} from '../../managed-server/lifecycle/knotportd-managed-tunnel-identity'
import type { KnotportdTerminalCensus } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import { wslHostStatusDetailText } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-failure-copy'
import type { WslRunningDistrosRead } from '../discovery/wsl-background-distro-gate'
import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslKnotportdConnection } from './wsl-knotportd-connection-types'
import type { WslKnotportdConnectOptions } from './wsl-knotportd-connection'
import type { WslKnotportdConnectionStatus } from './wsl-knotportd-connection-status'
import type { WslLivenessVerdict } from './wsl-knotportd-liveness-verdict'
import type { WslKnotportdReconnectBackoff } from './wsl-knotportd-reconnect-backoff'

export type WslKnotportdRecoveryReason = 'knotportd-exited' | 'distro-restarted' | 'distro-stopped'

export type WslKnotportdRecoveryContext = {
  distro: string
  backoff: WslKnotportdReconnectBackoff
  now: () => number
  /** False once the distro stopped being supervised or a newer recovery took over. */
  current: () => boolean
  wait: (delayMs: number) => Promise<void>
  publish: (status: WslKnotportdConnectionStatus) => void
  ensure: (options: WslKnotportdConnectOptions) => Promise<WslKnotportdConnection>
  collectCensus: (connection: WslKnotportdConnection) => Promise<KnotportdTerminalCensus>
  /** Records the new knotportd's identity and holds a fresh watch. */
  arm: (connection: WslKnotportdConnection) => Promise<void>
  readRunning: () => Promise<WslRunningDistrosRead>
}

/** Ends ready, failed, or with the verdict the background gate found instead (returned). */
export async function recoverWslKnotportd(
  context: WslKnotportdRecoveryContext,
  reason: WslKnotportdRecoveryReason
): Promise<WslLivenessVerdict | null> {
  const terminals = reason === 'knotportd-exited' ? 'unverifiable' : 'exited'
  for (;;) {
    const decision = context.backoff.next(context.now())
    if (decision.kind === 'give-up') {
      const gaveUp = wslHostStatusDetailText('restartGaveUp', {
        distro: context.distro,
        count: decision.attempts
      })
      context.publish({
        state: 'failed',
        reason: gaveUp.text,
        reasonCode: gaveUp.code,
        reasonParams: gaveUp.params,
        terminals
      })
      return null
    }
    const reconnecting = {
      state: 'reconnecting',
      reason,
      attempt: decision.attempt,
      terminals
    } as const
    context.publish({ ...reconnecting, retryInMs: decision.delayMs })
    await context.wait(decision.delayMs)
    if (!context.current()) {
      return null
    }
    const gate = backgroundRecoveryGate(await context.readRunning(), context.distro)
    if (gate || !context.current()) {
      return gate
    }
    try {
      const connection = await context.ensure({
        status: {
          pending: { ...reconnecting, retryInMs: null },
          ready: { ...reconnecting, reason: 'census', retryInMs: null }
        }
      })
      if (!context.current()) {
        return null
      }
      // Recount before marking terminals; the daemon may have preserved all sessions across knotportd loss.
      const census = await context.collectCensus(connection)
      await context.arm(connection)
      if (context.current()) {
        context.publish({ state: 'ready', census })
      }
      return null
    } catch (error) {
      console.warn(
        `[wsl] reconnect to ${context.distro} failed:`,
        error instanceof Error ? error.message : error
      )
      if (!context.current()) {
        return null
      }
      // Provably final (unsupported distro, changed account, sealed refusals); an unclassified `foreign` answer may be a restart, so it backs off.
      if (
        error instanceof KnotportdHostUnsupportedError ||
        error instanceof KnotportdManagedPairingRejectedError ||
        (error instanceof KnotportdManagedIdentityError &&
          (error.sealed || error.kind === 'replaced-server'))
      ) {
        context.publish({ state: 'failed', reason: error.message, terminals })
        return null
      }
    }
  }
}

/** null lets a background recovery go ahead: the distro is confirmed running. */
export function backgroundRecoveryGate(
  running: WslRunningDistrosRead,
  distro: string
): WslLivenessVerdict | null {
  if (running.status !== 'confirmed') {
    return { kind: 'unverifiable', reason: 'running-list-unavailable' }
  }
  const key = wslDistroHolderKey(distro)
  return running.distros.some((candidate) => wslDistroHolderKey(candidate) === key)
    ? null
    : { kind: 'distro-stopped', corroborated: false }
}
