// Pre-stop census can go stale; only fenced idle-daemon retirement proves snapshot replacement safe.
import {
  readRemoteKnotportdManagedStopTarget,
  type KnotportdManagedStopTarget
} from './knotportd-managed-remote-stop'
import { settleKnotportdDecommissionStop } from './knotportd-decommission-stop'
import type { KnotportdSlotOptions } from '../activation/knotportd-recovery-slot'
import type { KnotportdManagedStopRequest } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'

type KnotportdRollbackBarrier =
  | { state: 'retired' }
  | { state: 'withdrawn'; reason: string }
  /** Stop underway or unconfirmed; retain the fence. */
  | { state: 'unsettled'; reason: string }
  /** Exit without proof of idle terminals requires restarting the incumbent. */
  | { state: 'unproven'; reason: string }

export async function readKnotportdRollbackBarrierTarget(
  options: KnotportdSlotOptions,
  version: string
): Promise<KnotportdManagedStopTarget> {
  const target = await readRemoteKnotportdManagedStopTarget(options, version)
  return target.state === 'ready'
    ? target
    : {
        ...target,
        code: 'knotportd_rollback_terminal_barrier_unavailable',
        reason:
          `${target.reason} A rollback needs knotportd to prove no terminal runs at its stop; ` +
          'nothing was changed.'
      }
}

export async function stopIncumbentBehindTerminalBarrier(
  options: KnotportdSlotOptions,
  request: KnotportdManagedStopRequest,
  stillFenced: () => boolean
): Promise<KnotportdRollbackBarrier> {
  const settlement = await settleKnotportdDecommissionStop(options, request, stillFenced)
  if (settlement.state === 'withdrawn' || settlement.state === 'unsettled') {
    return { state: settlement.state, reason: settlement.reason }
  }
  if (settlement.retirement === 'retired') {
    return { state: 'retired' }
  }
  return {
    state: 'unproven',
    reason:
      `knotportd ${request.version} stopped, but its terminal daemon reported ` +
      `${settlement.retirement} work at the stop, so the older snapshot was not restored.`
  }
}

type KnotportdRollbackBarrierRefusal = {
  outcome: 'refused' | 'failed'
  code: string
  reason: string
  retainFence: boolean
  restartIncumbent: boolean
}

/** Only retired daemons permit replacing current state with an older snapshot. */
export function rollbackBarrierRefusal(
  barrier: KnotportdRollbackBarrier
): KnotportdRollbackBarrierRefusal | null {
  switch (barrier.state) {
    case 'retired':
      return null
    case 'withdrawn':
      return {
        outcome: 'failed',
        code: 'knotportd_rollback_stop_withdrawn',
        reason: barrier.reason,
        retainFence: false,
        restartIncumbent: false
      }
    case 'unsettled':
      return {
        outcome: 'failed',
        code: 'knotportd_rollback_stop_incomplete',
        reason: `${barrier.reason} Nothing was restored.`,
        retainFence: true,
        restartIncumbent: false
      }
    case 'unproven':
      return {
        outcome: 'refused',
        code: 'knotportd_rollback_terminals_at_stop',
        reason: barrier.reason,
        retainFence: false,
        restartIncumbent: true
      }
  }
}
