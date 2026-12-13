/** Reuse SSH update admission: keep newer, rolled-back or launch-rejected incumbents serving; fenced activation replans before committing. */
import {
  KNOTPORTD_HOST_NEWER_DEFERRAL_CODE,
  KNOTPORTD_UPDATE_WSL_MOVE_RUNNING_CODE,
  type WslHostDeferredUpdate,
  type WslHostPastLiveTerminals
} from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import { refuseKnotportdHostDowngrade } from '../../managed-server/activation/knotportd-host-version-admission'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { KnotportdActivationRecord } from '../../managed-server/activation/knotportd-activation-record'
import { readKnotportdActivationRecord } from '../../managed-server/activation/knotportd-activation-record-store'
import { readKnotportdActivationTransaction } from '../../managed-server/activation/knotportd-activation-transaction-store'
import { isWaitingKnotportdUpdateDeferral } from '../../managed-server/lifecycle/knotportd-managed-auto-update'
import {
  managedKnotportdUpdateForce,
  knotportdUpdateSkipRefusal,
  planKnotportdUpdateForIntent,
  type ManagedKnotportdAutoUpdatePlan,
  type KnotportdUpdateIntent
} from '../../managed-server/lifecycle/knotportd-managed-update-decision'
import {
  knotportdUpdateFailureThisLaunch,
  recordKnotportdUpdateFailedThisLaunch,
  type KnotportdUpdateFailure,
  type KnotportdUpdateFailureHost
} from '../../managed-server/lifecycle/knotportd-managed-update-failure-memory'
import { KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE } from '../../managed-server/activation/knotportd-installed-activation'
import {
  knotportdSlotDir,
  slotProvenStopped,
  type KnotportdSlotOptions
} from '../../managed-server/activation/knotportd-recovery-slot'
import { adoptRunningKnotportdVersion } from '../../managed-server/activation/knotportd-running-version-adoption'
import type { WslKnotportdLaunch } from './wsl-knotportd-launch-contract'
import type { KnotportdUpdateForce } from '../../managed-server/activation/knotportd-update-plan'
import {
  isForceableKnotportdDeferral,
  managedKnotportdDeployPolicy
} from '../../managed-server/lifecycle/knotportd-managed-runtime-context'
import type { KnotportdTerminalCensus } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'

type WslKnotportdReadyLaunch = Extract<WslKnotportdLaunch, { outcome: 'ready' }>

export type WslKnotportdUpdateAdmission =
  | {
      action: 'serve'
      version: string
      readiness: ServeReadiness
      deferredUpdate: WslHostDeferredUpdate | null
    }
  /** Another run holds the host fence; a later connect adopts or deploys. */
  | { action: 'defer'; deferredUpdate: WslHostDeferredUpdate }
  /** Deploy this app's build on this record. */
  | { action: 'deploy'; record: KnotportdActivationRecord }

export async function admitWslKnotportdUpdate(args: {
  slot: KnotportdSlotOptions
  record: KnotportdActivationRecord
  candidateVersion: string
  appVersion: string
  host: KnotportdUpdateFailureHost
  intent: KnotportdUpdateIntent
  /** A project move to this distro runs here: a redeploy would cut it off, even when forced. */
  moveRunning?: boolean
}): Promise<WslKnotportdUpdateAdmission> {
  const { record, candidateVersion, appVersion } = args
  const incumbent = record.active
  if (!incumbent) {
    return { action: 'deploy', record }
  }
  const failure = knotportdUpdateFailureThisLaunch(args.host)
  const plan = planKnotportdUpdateForIntent(args.intent, {
    record,
    candidateVersion,
    appVersion,
    failedBefore: failure !== null
  })
  const heldForMove = args.moveRunning === true && plan.action === 'update'
  if (!heldForMove && (plan.action !== 'skip' || plan.reason === 'current')) {
    return { action: 'deploy', record }
  }
  const adopted = await adoptRunningKnotportdVersion(args.slot, record, candidateVersion).catch(
    async (error: unknown) => {
      // An incumbent proven dead and unable to start has nothing to keep serving; deploy re-plans (#52171).
      const dir = (version: string): string => knotportdSlotDir(args.slot, version)
      const stopped = await slotProvenStopped(args.slot, dir(incumbent), [
        dir(candidateVersion)
      ]).catch(() => false)
      if (!stopped) {
        throw error
      }
      return null
    }
  )
  if (!adopted) {
    // Nothing active any more: deploy on the record the wake read; its fenced admission re-plans.
    return { action: 'deploy', record: await readKnotportdActivationRecord(args.slot) }
  }
  if ('outcome' in adopted) {
    const { candidateVersion: version, code, reason, forceable } = adopted
    return {
      action: 'defer',
      deferredUpdate: { candidateVersion: version, code, reason, forceable: forceable === true }
    }
  }
  return {
    action: 'serve',
    version: adopted.version,
    readiness: adopted.readiness,
    deferredUpdate:
      adopted.version === candidateVersion
        ? null
        : heldForMove
          ? {
              candidateVersion,
              code: KNOTPORTD_UPDATE_WSL_MOVE_RUNNING_CODE,
              reason:
                'A project is moving to this WSL host; its server updates once the move finishes.',
              forceable: false
            }
          : skippedUpdateHint(plan, failure, record, candidateVersion, appVersion)
  }
}

/** The launch an admission ends in, or the record to deploy on. */
export async function admitWslKnotportdLaunch(
  args: Parameters<typeof admitWslKnotportdUpdate>[0],
  distro: string,
  readyLaunch: (serving: {
    fullVersion: string
    readiness: ServeReadiness
  }) => Promise<WslKnotportdReadyLaunch>
): Promise<WslKnotportdLaunch | KnotportdActivationRecord> {
  const admission = await admitWslKnotportdUpdate(args)
  if (admission.action === 'deploy') {
    return admission.record
  }
  if (admission.action === 'defer') {
    return { outcome: 'deferred', distro, ...admission.deferredUpdate }
  }
  const ready = await readyLaunch({
    fullVersion: admission.version,
    readiness: admission.readiness
  })
  return admission.deferredUpdate ? { ...ready, deferredUpdate: admission.deferredUpdate } : ready
}

/** Offer Update/Force for retriable host deferrals; newer hosts get no hint because Update cannot change that refusal. */
function skippedUpdateHint(
  plan: ManagedKnotportdAutoUpdatePlan,
  failure: KnotportdUpdateFailure | null,
  record: KnotportdActivationRecord,
  candidateVersion: string,
  appVersion: string
): WslHostDeferredUpdate | null {
  if (plan.action !== 'skip') {
    return null
  }
  if (plan.reason === 'failed-before' && failure) {
    return { candidateVersion, ...failure, forceable: true }
  }
  const refusal =
    plan.reason === 'rolled-back'
      ? knotportdUpdateSkipRefusal(plan, record, candidateVersion, appVersion)
      : null
  return refusal
    ? {
        candidateVersion,
        code: KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE,
        reason: refusal,
        forceable: true
      }
    : null
}

/** Do not retry rejected/thrown incumbent updates this launch, matching SSH. Waits/policy refusals never attempted activation and record no failure. */
export function recordWslKnotportdUpdateFailure(
  host: KnotportdUpdateFailureHost,
  incumbentVersion: string | null,
  failure: KnotportdUpdateFailure | null
): void {
  if (incumbentVersion && failure) {
    recordKnotportdUpdateFailedThisLaunch(host, failure)
  }
}

export function wslKnotportdDeferralFailure(deployed: {
  code: string
  reason: string
}): KnotportdUpdateFailure | null {
  return isWaitingKnotportdUpdateDeferral(deployed.code) ||
    deployed.code === KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE
    ? null
    : { code: deployed.code, reason: deployed.reason }
}

/** A policy refusal over a host a newer Knotport runs gets its own code: an Update cannot pass it. */
export async function wslKnotportdDeferralCode(
  slot: KnotportdSlotOptions,
  deployed: { code: string; fullVersion: string },
  appVersion: string
): Promise<string> {
  if (deployed.code !== KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE) {
    return deployed.code
  }
  const record = await readKnotportdActivationRecord(slot).catch(() => null)
  return record && refuseKnotportdHostDowngrade(record, deployed.fullVersion, appVersion)
    ? KNOTPORTD_HOST_NEWER_DEFERRAL_CODE
    : deployed.code
}

/** The record only once the incumbent is back and no journal awaits recovery; else null. */
export async function readRestoredWslKnotportdRecord(
  slot: KnotportdSlotOptions,
  incumbent: string
): Promise<KnotportdActivationRecord | null> {
  // Unreadable transaction state proves no restoration; preserve the rejection.
  if (await readKnotportdActivationTransaction(slot).catch(() => true)) {
    return null
  }
  const record = await readKnotportdActivationRecord(slot).catch(() => null)
  return record?.active === incumbent ? record : null
}

/**
 * Passing live terminals stays an Update (its admission keeps refusing a newer Knotport's host) and
 * passes only a counted census; only a confirmed Update anyway passes an uncounted one, and plain
 * Force defers that back to the confirm.
 */
export function wslKnotportdDeployForce(
  intent: KnotportdUpdateIntent,
  pastLiveTerminals: WslHostPastLiveTerminals | undefined
): KnotportdUpdateForce | undefined {
  if (pastLiveTerminals) {
    return managedKnotportdUpdateForce({ pastLiveTerminals })
  }
  return intent === 'force' ? 'live-terminals' : undefined
}

/** SSH's deploy policy for this intent, with the force passing live terminals implies. */
export function wslKnotportdDeployPolicy(
  ...[context, appVersion, intent, pastLiveTerminals]: Parameters<
    typeof managedKnotportdDeployPolicy
  >
): ReturnType<typeof managedKnotportdDeployPolicy> & { force: KnotportdUpdateForce | undefined } {
  return {
    ...managedKnotportdDeployPolicy(context, appVersion, intent, pastLiveTerminals),
    force: wslKnotportdDeployForce(intent, pastLiveTerminals)
  }
}

/** A deferred deploy as the host row shows it, with whether its census counted no chats. */
export async function wslKnotportdDeferredUpdate(
  slot: KnotportdSlotOptions,
  deployed: { code: string; reason: string; fullVersion: string; forceable?: true },
  appVersion: string,
  incumbent: { version: string | null; census: KnotportdTerminalCensus | undefined }
): Promise<WslHostDeferredUpdate> {
  return {
    candidateVersion: deployed.fullVersion,
    code: await wslKnotportdDeferralCode(slot, deployed, appVersion),
    reason: deployed.reason,
    incumbentVersion: incumbent.version,
    forceable:
      isForceableKnotportdDeferral(deployed) ||
      deployed.code === KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE,
    // Only a counted zero lets passing live terminals proceed; older servers report no chat count.
    ...(incumbent.census?.chatSessions === 0 ? { countedNoChats: true as const } : {}),
    ...(incumbent.census?.incumbentStopped ? { incumbentStopped: true as const } : {})
  }
}
