import { writeKnotportdActivationRecord } from '../activation/knotportd-activation-record-store'
import type { KnotportdActivationRecoveryResult } from '../activation/knotportd-activation-recovery'
import type { KnotportdDecommissionRecoveryPlan } from './knotportd-decommission-transaction'
import {
  recoverFencedKnotportdStop,
  settleKnotportdDecommissionStop
} from './knotportd-decommission-stop'
import {
  knotportdLivenessProbeCommand,
  knotportdLivenessProvenExited,
  parseKnotportdLiveness
} from '../install/knotportd-remote-launch'
import { execKnotportdRemote } from '../install/knotportd-remote-runtime-control'
import {
  ensureKnotportdSlotServing,
  knotportdSlotDir,
  resolveKnotportdSlotIdentity,
  type KnotportdSlotOptions
} from '../activation/knotportd-recovery-slot'

/** Only proven exit clears an interrupted decommission journal. */
export async function reconcileKnotportdDecommission(
  options: KnotportdSlotOptions,
  plan: KnotportdDecommissionRecoveryPlan
): Promise<KnotportdActivationRecoveryResult> {
  if (plan.action === 'keep-serving') {
    const identity = await resolveKnotportdSlotIdentity(options, plan.version)
    return {
      outcome: 'recovered',
      resolution: 'restored-incumbent',
      activeVersion: plan.version,
      readiness: await ensureKnotportdSlotServing(options, identity)
    }
  }
  if (plan.action === 'resume-stop') {
    const settlement = await (plan.request.schemaVersion === 2
      ? recoverFencedKnotportdStop(options, plan.request)
      : settleKnotportdDecommissionStop(options, plan.request))
    if (settlement.state === 'unsettled') {
      return {
        outcome: 'refused',
        verdict: settlement.verdict,
        code: 'knotportd_recovery_decommission_unsettled',
        reason: settlement.reason
      }
    }
    if (settlement.state === 'withdrawn') {
      return reconcileKnotportdDecommission(options, {
        action: 'keep-serving',
        version: plan.request.version
      })
    }
    return reconcileKnotportdDecommission(options, {
      action: 'confirm-decommissioned',
      version: plan.request.version,
      record: plan.record
    })
  }
  // Live or unanswered slots retain the fence; only proven exit permits commit.
  const liveness = parseKnotportdLiveness(
    await execKnotportdRemote(
      options,
      knotportdLivenessProbeCommand(options.host, knotportdSlotDir(options, plan.version))
    )
  )
  if (!knotportdLivenessProvenExited(liveness)) {
    return {
      outcome: 'refused',
      verdict: liveness === 'LIVE' ? 'live' : 'unverifiable',
      code: 'knotportd_recovery_decommissioned_slot_not_exited',
      reason: `knotportd ${plan.version} is recorded as stopped but is ${liveness.toLowerCase()}.`
    }
  }
  if (plan.record) {
    await writeKnotportdActivationRecord(options, plan.record)
  }
  return { outcome: 'recovered', resolution: 'committed', activeVersion: null, readiness: null }
}
