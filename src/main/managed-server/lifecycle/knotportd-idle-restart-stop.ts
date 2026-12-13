/**
 * The stop half of restarting an idle knotportd in place: under the host lock, recount with terminal
 * admission closed, and stop only at zero terminals, retiring the idle daemon with it. The caller
 * wakes the slot again over its own transport (an SSH restart, or a WSL host relaunch).
 */
import { randomUUID } from 'node:crypto'
import {
  withKnotportdActivationLock,
  type KnotportdActivationLockControl
} from '../activation/knotportd-activation-lock'
import { readKnotportdActivationRecord } from '../activation/knotportd-activation-record-store'
import { runFencedStop, type updateTerminalCounts } from '../activation/knotportd-fenced-stop'
import type { KnotportdTerminalCensus } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import type { KnotportdSlotOptions } from '../activation/knotportd-recovery-slot'
import {
  createKnotportdManagedStopRequest,
  readRemoteKnotportdManagedStopTarget
} from './knotportd-managed-remote-stop'
import { stopIncumbentBehindTerminalBarrier } from './knotportd-rollback-terminal-barrier'

export type KnotportdIdleRestartStop =
  | { state: 'retired'; version: string }
  /** The surviving daemon still spawns terminals with old attribution. */
  | { state: 'daemon-kept'; version: string; reason: string }
  /** Serving or possibly stopping; do not start another instance. */
  | { state: 'kept'; reason: string; mayBeStopping?: true }
  | { state: 'terminals-running'; liveSessions: number | null; liveRelays?: number | null }

type RestartCounts = Pick<
  ReturnType<typeof updateTerminalCounts>,
  'recountCensus' | 'releaseIncumbentAdmission'
> & {
  /** Other live work on the fenced recount that keeps the server serving, as the kept reason. */
  refuseOtherWork?: (census: KnotportdTerminalCensus) => string | null
}

/** Stops the active knotportd only if a fenced recount proves zero terminals. */
export async function stopIdleKnotportdForRestart(
  slot: KnotportdSlotOptions,
  counts: RestartCounts
): Promise<KnotportdIdleRestartStop> {
  return await withKnotportdActivationLock(
    slot,
    (lock) => recountThenStop(slot, lock, counts),
    (): KnotportdIdleRestartStop => ({
      state: 'kept',
      reason: 'An update, rollback or recovery holds this host; try again when it finishes.'
    })
  )
}

/** Only the host lock holder may close/reopen admission, preserving other runs' fences. */
async function recountThenStop(
  slot: KnotportdSlotOptions,
  lock: KnotportdActivationLockControl,
  counts: RestartCounts
): Promise<KnotportdIdleRestartStop> {
  // Check the slot under the lock before asking that same runtime for a fence.
  const active = (await readKnotportdActivationRecord(slot)).active
  if (!active) {
    return { state: 'kept', reason: 'This host has no activated Knotport server.' }
  }
  const target = await readRemoteKnotportdManagedStopTarget(slot, active)
  if (target.state === 'refused') {
    return { state: 'kept', reason: target.reason }
  }
  const transactionId = randomUUID()
  const fenced = await runFencedStop({
    ...counts,
    admissionFenceId: target.fencedManagedStop ? transactionId : undefined,
    now: Date.now,
    refuse: (census): KnotportdIdleRestartStop | null => {
      if (census.liveSessions !== 0) {
        return {
          state: 'terminals-running',
          liveSessions: census.liveSessions,
          liveRelays: census.liveRelays
        }
      }
      const otherWork =
        counts.refuseOtherWork?.(census) ??
        ((census.chatSessions ?? 0) > 0
          ? 'Chats are running on this server. Close them before restarting it.'
          : target.fencedManagedStop && census.chatSessions !== 0
            ? 'Knotport could not verify that the server has no running chats. Retry when the host answers.'
            : null)
      return otherWork === null ? null : { state: 'kept', reason: otherWork }
    },
    stale: (): KnotportdIdleRestartStop => STALE_COUNT,
    stop: (stillFenced, deadline) =>
      stopRetiringIdleDaemon(
        slot,
        lock,
        createKnotportdManagedStopRequest(target.context, transactionId, deadline),
        stillFenced
      ),
    // Woken servers start with admission open; only unsent stops need reopening.
    stopMayHaveBeenSent: (outcome) =>
      outcome.state === 'retired' ||
      outcome.state === 'daemon-kept' ||
      (outcome.state === 'kept' && outcome.mayBeStopping === true)
  })
  return 'refused' in fenced ? fenced.refused : fenced.stopped
}

const STALE_COUNT: KnotportdIdleRestartStop = {
  state: 'kept',
  reason: 'The terminal count went stale before the stop. Restart again.'
}

async function stopRetiringIdleDaemon(
  slot: KnotportdSlotOptions,
  lock: KnotportdActivationLockControl,
  request: ReturnType<typeof createKnotportdManagedStopRequest>,
  stillFenced: () => boolean
): Promise<KnotportdIdleRestartStop> {
  const barrier = await stopIncumbentBehindTerminalBarrier(slot, request, stillFenced)
  switch (barrier.state) {
    case 'retired':
      return { state: 'retired', version: request.version }
    case 'unproven':
      return {
        state: 'daemon-kept',
        version: request.version,
        reason:
          'This host’s Knotport server restarted, but its terminal daemon kept running because a terminal ' +
          'was open at the stop, so terminals may still lack local network access.'
      }
    case 'unsettled':
      // Recovery must retain the fence while knotportd may still be stopping.
      lock.retain()
      return { state: 'kept', reason: barrier.reason, mayBeStopping: true }
    case 'withdrawn':
      return { state: 'kept', reason: barrier.reason }
  }
}
