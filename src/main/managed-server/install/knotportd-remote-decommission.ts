// Journal instance-bound stop under the activation fence; refuse live/unknown terminal census and deactivate only after proven exit.
import { randomUUID } from 'node:crypto'
import type { KnotportdActivationRecord } from '../activation/knotportd-activation-record'
import {
  readKnotportdActivationRecord,
  writeKnotportdActivationRecord
} from '../activation/knotportd-activation-record-store'
import { sameKnotportdActivationRecord } from '../activation/knotportd-activation-transaction'
import { writeKnotportdActivationTransaction } from '../activation/knotportd-activation-transaction-store'
import { withKnotportdActivationLock } from '../activation/knotportd-activation-lock'
import { knotportdActivationFenceRefusal } from '../activation/knotportd-activation-fence-hold'
import { runFencedStop } from '../activation/knotportd-fenced-stop'
import {
  committedKnotportdDecommissionRecord,
  createKnotportdDecommissionTransaction,
  withKnotportdDecommissionProcessExited,
  withKnotportdDecommissionStopDispatched
} from '../lifecycle/knotportd-decommission-transaction'
import {
  createKnotportdManagedStopRequest,
  readRemoteKnotportdManagedStopTarget
} from '../lifecycle/knotportd-managed-remote-stop'
import { settleKnotportdDecommissionStop } from '../lifecycle/knotportd-decommission-stop'
import type { KnotportdSlotOptions } from '../activation/knotportd-recovery-slot'
import type { KnotportdDecommissionResult } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-decommission'
import {
  describeKnotportdLiveWork,
  KNOTPORTD_UPDATE_ADMISSION_FENCE_MS,
  type KnotportdTerminalCensus
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import type { KnotportdTerminalCensusRequestOptions } from '../lifecycle/knotportd-terminal-census-client'

type KnotportdDecommissionOptions = KnotportdSlotOptions & {
  /** Refuse if the host record changed since caller review. */
  record: KnotportdActivationRecord
  /** Fresh census must prove no live or uncounted terminals. */
  census: KnotportdTerminalCensus
  fencedCensus?: (
    options: KnotportdTerminalCensusRequestOptions
  ) => Promise<KnotportdTerminalCensus>
  now?: () => Date
}

type Refusal = Extract<KnotportdDecommissionResult, { outcome: 'refused' }>

function refuse(verdict: Refusal['verdict'], code: string, reason: string): Refusal {
  return { outcome: 'refused', verdict, code, reason }
}

function censusRefusal(census: KnotportdTerminalCensus): Refusal | null {
  if (census.liveSessions === null) {
    return refuse(
      'unverifiable',
      'knotportd_decommission_census_unavailable',
      'The terminal daemon did not answer a session count, so decommissioning could end ' +
        'running work. Retry when the host answers.'
    )
  }
  if (census.liveSessions > 0) {
    return refuse(
      'live',
      'knotportd_decommission_terminals_running',
      `This host still has ${describeKnotportdLiveWork(census.liveSessions, census.liveRelays)}. ` +
        'Close them before decommissioning the server.'
    )
  }
  return null
}

export async function decommissionRemoteKnotportd(
  options: KnotportdDecommissionOptions
): Promise<KnotportdDecommissionResult> {
  const now = options.now ?? ((): Date => new Date())
  return withKnotportdActivationLock(
    options,
    async (lock) => {
      const record = await readKnotportdActivationRecord(options)
      if (!sameKnotportdActivationRecord(record, options.record)) {
        return refuse(
          'unverifiable',
          'knotportd_decommission_record_changed',
          'The host activation record changed since it was reviewed. Refresh and try again.'
        )
      }
      const activeVersion = record.active
      if (!activeVersion) {
        return refuse(
          'unverifiable',
          'knotportd_decommission_nothing_active',
          'No knotportd version is active on this host, so there is nothing to decommission.'
        )
      }
      const census = censusRefusal(options.census)
      if (census) {
        return census
      }
      const target = await readRemoteKnotportdManagedStopTarget(options, activeVersion)
      if (target.state === 'refused') {
        return refuse(target.verdict, target.code, target.reason)
      }

      let transaction = createKnotportdDecommissionTransaction({
        transactionId: randomUUID(),
        recordBefore: { ...record, active: activeVersion },
        now: now()
      })
      const prepared = transaction
      const prepare = () => writeKnotportdActivationTransaction(options, prepared)
      const stale = (): Refusal =>
        refuse(
          'unverifiable',
          'knotportd_decommission_census_stale',
          'The terminal count may have gone stale before stopping the server. Retry when ready.'
        )
      const dispatch = async (admissionDeadline?: number, stillFenced?: () => boolean) => {
        lock.retainOnError()
        const stopRequest = createKnotportdManagedStopRequest(
          target.context,
          transaction.transactionId,
          admissionDeadline
        )
        // Persist the exact request before the command may deliver it.
        transaction = withKnotportdDecommissionStopDispatched(prepared, stopRequest, now())
        await writeKnotportdActivationTransaction(options, transaction)
        if (stillFenced && !stillFenced()) {
          await prepare()
          return { state: 'stale' as const }
        }
        return settleKnotportdDecommissionStop(options, stopRequest, stillFenced)
      }
      let settlement: Awaited<ReturnType<typeof dispatch>>
      const count = options.fencedCensus
      if (target.fencedManagedStop && count) {
        const fenced = await runFencedStop({
          admissionFenceId: transaction.transactionId,
          recountCensus: (admissionFenceId) =>
            count({ admissionFenceId, closeAdmissionForMs: KNOTPORTD_UPDATE_ADMISSION_FENCE_MS }),
          releaseIncumbentAdmission: async (admissionFenceId) => {
            await count({ admissionFenceId, closeAdmissionForMs: 0 })
          },
          now: () => now().getTime(),
          refuse: (recount) => censusRefusal(recount) ?? fencedCensusRefusal(recount),
          prepare,
          stale,
          stop: (stillFenced, deadline) => dispatch(deadline, stillFenced),
          stopMayHaveBeenSent: (result) => result.state === 'unsettled' || result.state === 'exited'
        })
        if ('refused' in fenced) {
          return fenced.refused
        }
        settlement = fenced.stopped
      } else {
        await prepare()
        settlement = await dispatch()
      }
      if (settlement.state === 'stale') {
        return stale()
      }
      if (settlement.state === 'withdrawn') {
        return refuse(
          settlement.verdict,
          'knotportd_decommission_stop_withdrawn',
          settlement.reason
        )
      }
      if (settlement.state === 'unsettled') {
        lock.retain()
        return refuse(
          settlement.verdict,
          'knotportd_decommission_stop_unsettled',
          settlement.reason
        )
      }
      transaction = withKnotportdDecommissionProcessExited(transaction, now())
      await writeKnotportdActivationTransaction(options, transaction)
      await writeKnotportdActivationRecord(
        options,
        committedKnotportdDecommissionRecord(transaction)
      )
      return {
        outcome: 'decommissioned',
        version: activeVersion,
        retirement: settlement.retirement
      }
    },
    async () => {
      const refusal = await knotportdActivationFenceRefusal(options, 'stop')
      return refuse('unverifiable', refusal.code, refusal.reason)
    }
  )
}

function fencedCensusRefusal(census: KnotportdTerminalCensus): Refusal | null {
  if (!census.admissionClosedUntil || census.chatSessions == null) {
    return refuse(
      'unverifiable',
      'knotportd_decommission_census_unavailable',
      'The server could not fence new launches and count live work. Retry when the host answers.'
    )
  }
  if (census.chatSessions > 0) {
    return refuse(
      'live',
      'knotportd_decommission_chats_running',
      'Chats are still running on this host. Close them before decommissioning the server.'
    )
  }
  return null
}
