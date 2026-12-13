/** Retry live fences later, clear abandoned bare fences, and require recovery for interrupted journaled state. */
import {
  knotportdActivationFenceExists,
  withStaleKnotportdActivationRecoveryLock,
  type KnotportdActivationLockOptions
} from './knotportd-activation-lock'
import { readKnotportdActivationTransaction } from './knotportd-activation-transaction-store'
import { knotportdActivationFenceLockDir } from './knotportd-activation-transaction'
import { isRelayInstallLockStale } from '../install/remote-install-lock'
import { findExitedOwnLockToken } from './knotportd-exited-own-lock'
import { knotportdRemoteBaseDir } from '../install/knotportd-remote-windows-node'

export const KNOTPORTD_ACTIVATION_FENCE_BUSY_CODE = 'knotportd_activation_fence_busy'
const KNOTPORTD_ACTIVATION_RECOVERY_REQUIRED_CODE = 'knotportd_activation_recovery_required'

type KnotportdActivationFenceRefusal = {
  code: string
  reason: string
  /** Bare stale fence cleared; the caller may retry immediately. */
  cleared?: true
}

export async function knotportdActivationFenceRefusal(
  options: KnotportdActivationLockOptions,
  attempt: string
): Promise<KnotportdActivationFenceRefusal> {
  const lockDir = knotportdActivationFenceLockDir(options.host, options.remoteHome)
  const journal = (await readKnotportdActivationTransaction(options).catch(() => null)) !== null
  const baseDir = knotportdRemoteBaseDir(options.host, options.remoteHome)
  const stale =
    (await findExitedOwnLockToken(options, lockDir, { baseDir, guardsStateMutation: true })) !==
      null || (await isRelayInstallLockStale(options.conn, lockDir, options.host))
  if (stale && !journal && (await clearAbandonedFence(options))) {
    return {
      code: KNOTPORTD_ACTIVATION_FENCE_BUSY_CODE,
      reason: `An abandoned fence held this host and was cleared; the ${attempt} is retried.`,
      cleared: true
    }
  }
  const stuck =
    stale || (journal && !(await knotportdActivationFenceExists(options).catch(() => true)))
  return stuck
    ? {
        code: KNOTPORTD_ACTIVATION_RECOVERY_REQUIRED_CODE,
        reason: `An interrupted update or stop holds this host, so the ${attempt} did not start. Recover it first.`
      }
    : {
        code: KNOTPORTD_ACTIVATION_FENCE_BUSY_CODE,
        reason: `Another run is changing this host’s Knotport server, so the ${attempt} did not start. It is retried on a later connect.`
      }
}

/** Drop a stale fence only after rechecking under takeover that no journal appeared. */
async function clearAbandonedFence(options: KnotportdActivationLockOptions): Promise<boolean> {
  try {
    return await withStaleKnotportdActivationRecoveryLock(options, async (lock) => {
      if (await readKnotportdActivationTransaction(options)) {
        lock.retain()
        return false
      }
      return true
    })
  } catch {
    // Failed takeover leaves the fence intact for normal refusal classification.
    return false
  }
}
