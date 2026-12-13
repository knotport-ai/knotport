// Knotportd exit does not prove terminal exit: the terminal daemon can outlive the server.
import { KNOTPORTD_FENCE_OWNER_FILENAME } from '../activation/knotportd-activation-fence-scope'
import type { ServeReadiness } from '../../server/serve-readiness'
import { readKnotportdActivationRecord } from '../activation/knotportd-activation-record-store'
import { randomUUID } from 'node:crypto'
import {
  knotportdActivationFenceExists,
  releaseKnotportdActivationFence,
  withKnotportdActivationLock
} from '../activation/knotportd-activation-lock'
import { knotportdLivenessProvenExited } from '../install/knotportd-remote-launch'
import { readBoundedKnotportdRemoteRecord } from '../install/knotportd-remote-record-file'
import { knotportdActivationFenceLockDir } from '../activation/knotportd-activation-transaction'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'

import { readKnotportdActivationTransaction } from '../activation/knotportd-activation-transaction-store'
import {
  KNOTPORTD_RECOVERY_UNVERIFIABLE_CODE,
  recoverInterruptedKnotportdActivation
} from '../activation/knotportd-activation-recovery'
import {
  ensureKnotportdSlotServing,
  knotportdSlotDir,
  resolveKnotportdSlotIdentity,
  slotLiveness,
  type KnotportdSlotOptions
} from '../activation/knotportd-recovery-slot'

type KnotportdManagedWake =
  | { outcome: 'serving' | 'not-activated' | 'unverifiable' }
  /** A recovery launch that failed is still a failed run. */
  | { outcome: 'fenced'; launchFailure?: Error }
  | { outcome: 'started'; readiness: ServeReadiness }
  | { outcome: 'recovery-refused'; reason: string; launchFailure?: Error }

/** Proven stopped, but the caller's gate refused a new launch; only gated wakes can see it. */
type KnotportdManagedGatedWake = KnotportdManagedWake | { outcome: 'launch-refused' }

/** Start only proven-stopped active slots; leave live or unverifiable processes alone. */
export function wakeStoppedManagedKnotportd(
  options: KnotportdSlotOptions,
  onStarting?: () => void
): Promise<KnotportdManagedWake>
/** `mayLaunch` is checked under the fence, at the launch decision itself. */
export function wakeStoppedManagedKnotportd(
  options: KnotportdSlotOptions,
  onStarting: (() => void) | undefined,
  mayLaunch: () => boolean
): Promise<KnotportdManagedGatedWake>
export function wakeStoppedManagedKnotportd(
  options: KnotportdSlotOptions,
  onStarting: () => void = () => {},
  mayLaunch: () => boolean = () => true
): Promise<KnotportdManagedGatedWake> {
  return serializedWake(options, (host) => wakeAfterPrior(options, host, onStarting, mayLaunch))
}

/**
 * WSL's same-version connect: one fence both confirms `expectActive` is still the active slot
 * and starts it if proven stopped. 'replan' means another version is active now; 'fenced' that
 * the fence was busy. Either way the caller takes the full deploy and wake.
 */
export function wakeExpectedKnotportdUnderOneFence(
  options: KnotportdSlotOptions,
  expectActive: string
): Promise<KnotportdManagedWake | { outcome: 'replan' }> {
  return serializedWake(options, async (host) => {
    // An earlier wake's dropped fence is reclaimed only by the full wake, which knows its token.
    if (interruptedWakes.has(host)) {
      return { outcome: 'fenced' }
    }
    // Record ownership before acquisition, as the wake does: a dropped reply leaves a fence only it can reclaim.
    const token = randomUUID()
    interruptedWakes.set(host, token)
    const result = await withKnotportdActivationLock(
      options,
      async (): Promise<KnotportdManagedWake | { outcome: 'replan' }> => {
        if ((await readKnotportdActivationRecord(options)).active !== expectActive) {
          return { outcome: 'replan' }
        }
        const liveness = await slotLiveness(options, knotportdSlotDir(options, expectActive))
        if (!knotportdLivenessProvenExited(liveness)) {
          return { outcome: liveness === 'LIVE' ? 'serving' : 'unverifiable' }
        }
        const identity = await resolveKnotportdSlotIdentity(options, expectActive)
        return {
          outcome: 'started',
          readiness: await ensureKnotportdSlotServing(options, identity)
        }
      },
      (): KnotportdManagedWake => ({ outcome: 'fenced' }),
      token
    )
    if (interruptedWakes.get(host) === token) {
      interruptedWakes.delete(host)
    }
    return result
  })
}

function serializedWake<T>(
  options: KnotportdSlotOptions,
  run: (host: string) => Promise<T>
): Promise<T> {
  const host = wakeHostKey(options)
  // Serialize per host before remote work so reconnect cannot race an earlier wake's unexplained fence.
  const prior = runningWakes.get(host)
  const wake = (async (): Promise<T> => {
    await prior?.catch(() => {})
    return run(host)
  })()
  runningWakes.set(host, wake)
  void wake
    .catch(() => {})
    .finally(() => {
      if (runningWakes.get(host) === wake) {
        runningWakes.delete(host)
      }
    })
  return wake
}

async function wakeAfterPrior(
  options: KnotportdSlotOptions,
  host: string,
  onStarting: () => void,
  mayLaunch: () => boolean
): Promise<KnotportdManagedGatedWake> {
  const before = await readKnotportdActivationRecord(options)
  if (!before.active) {
    return { outcome: 'not-activated' }
  }
  const liveness = await slotLiveness(options, knotportdSlotDir(options, before.active))
  if (!knotportdLivenessProvenExited(liveness)) {
    await forgetSettledInterruptedWake(options, host, liveness === 'LIVE')
    return { outcome: liveness === 'LIVE' ? 'serving' : 'unverifiable' }
  }
  if (!(await knotportdActivationFenceExists(options))) {
    interruptedWakes.delete(host)
  } else if (!(await releaseOwnInterruptedWakeFence(options, host))) {
    // Recovery can relaunch the slot, so a refused launch skips it too.
    if (!mayLaunch()) {
      return { outcome: 'launch-refused' }
    }
    const recovered = await recoverAbandonedFence(options, onStarting)
    if (recovered) {
      return recovered
    }
  }
  // Record ownership before acquisition: dropped replies can leave fences only this token can reclaim.
  const token = randomUUID()
  interruptedWakes.set(host, token)
  const result = await withKnotportdActivationLock(
    options,
    async (): Promise<KnotportdManagedGatedWake> => {
      // Other clients may change the active slot; reread under the fence.
      const active = (await readKnotportdActivationRecord(options)).active
      if (!active) {
        return { outcome: 'not-activated' }
      }
      if (!mayLaunch()) {
        return { outcome: 'launch-refused' }
      }
      const identity = await resolveKnotportdSlotIdentity(options, active)
      onStarting()
      return { outcome: 'started', readiness: await ensureKnotportdSlotServing(options, identity) }
    },
    (): KnotportdManagedWake => ({ outcome: 'fenced' }),
    token
  )
  if (interruptedWakes.get(host) === token) {
    interruptedWakes.delete(host)
  }
  return result
}

/** Recover abandoned journals under stale, previous-boot or proven-exited fences; busy runs retain ownership. */
async function recoverAbandonedFence(
  options: KnotportdSlotOptions,
  onStarting: () => void
): Promise<KnotportdManagedWake | null> {
  const recovery = await recoverInterruptedKnotportdActivation(options)
  switch (recovery.outcome) {
    case 'none':
      return null
    case 'pending':
      return { outcome: 'fenced' }
    case 'refused': {
      // A failed launch inside recovery is still a failed run.
      const failure = recovery.launchFailure ? { launchFailure: recovery.launchFailure } : {}
      // Retry unverifiable recovery at the next fence check, as with a busy owner.
      return recovery.code === KNOTPORTD_RECOVERY_UNVERIFIABLE_CODE
        ? { outcome: 'fenced', ...failure }
        : { outcome: 'recovery-refused', reason: recovery.reason, ...failure }
    }
    case 'recovered':
      if (!recovery.readiness) {
        return { outcome: 'not-activated' }
      }
      onStarting()
      return { outcome: 'started', readiness: recovery.readiness }
  }
}

const runningWakes = new Map<string, Promise<unknown>>()

const interruptedWakes = new Map<string, string>()

function wakeOwnerPath(options: KnotportdSlotOptions): string {
  return joinRemotePath(
    options.host,
    knotportdActivationFenceLockDir(options.host, options.remoteHome),
    KNOTPORTD_FENCE_OWNER_FILENAME
  )
}

function wakeHostKey(options: KnotportdSlotOptions): string {
  return `${options.conn.getTarget().id}\0${options.remoteHome}`
}

/**
 * A serving slot skips the fence branch that clears an interrupted wake's token, which would
 * keep the one-fence wake off until restart. Forget it once its fence is gone or another owner's;
 * an unanswered probe proves neither, so the token stays. A fence still ours whose dropped launch
 * did start the slot (proven LIVE, no journal) is released, or deploys would wait for it to age out.
 */
async function forgetSettledInterruptedWake(
  options: KnotportdSlotOptions,
  host: string,
  slotLive: boolean
): Promise<void> {
  const token = interruptedWakes.get(host)
  if (!token) {
    return
  }
  try {
    const owner = (await knotportdActivationFenceExists(options))
      ? await readBoundedKnotportdRemoteRecord(options, wakeOwnerPath(options), 64)
      : null
    const ours = owner?.state === 'present' && owner.raw.trim() === token
    if (ours && slotLive && !(await readKnotportdActivationTransaction(options))) {
      // The release command re-proves the owner token on the host before removing anything.
      await releaseKnotportdActivationFence(options, token)
    } else if (ours || owner?.state === 'absent') {
      return
    }
    if (interruptedWakes.get(host) === token) {
      interruptedWakes.delete(host)
    }
  } catch {
    // Unverifiable: keep the token for the next wake.
  }
}

/** Reclaim only this client's journal-free interrupted fence after proving slot exit. */
async function releaseOwnInterruptedWakeFence(
  options: KnotportdSlotOptions,
  host: string
): Promise<boolean> {
  const token = interruptedWakes.get(host)
  if (!token || (await readKnotportdActivationTransaction(options))) {
    return false
  }
  // A new owner may not have written its token yet; absence cannot prove this fence ours.
  const owner = await readBoundedKnotportdRemoteRecord(options, wakeOwnerPath(options), 64)
  if (owner.state !== 'present' || owner.raw.trim() !== token) {
    interruptedWakes.delete(host)
    return false
  }
  await releaseKnotportdActivationFence(options, token)
  interruptedWakes.delete(host)
  return true
}
