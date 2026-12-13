import {
  compareAppVersions,
  isValidAppVersion
} from '../../../shared/app-lifecycle/identity/app-version'
import type { KnotportdManagedPastLiveTerminals } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import type { KnotportdActivationRecord } from '../activation/knotportd-activation-record'
import type { KnotportdUpdateForce } from '../activation/knotportd-update-plan'
import {
  refuseKnotportdHostDowngrade,
  type KnotportdHostVersionRefusal
} from '../activation/knotportd-host-version-admission'

export type ManagedKnotportdAutoUpdateSkip =
  | 'current'
  | 'no-template'
  | 'rolled-back'
  | 'failed-before'
  | 'migrating'
  | KnotportdHostVersionRefusal

/** Connect honors all skips; Update retries local failures/rollbacks; Force also lifts version skips. */
export type KnotportdUpdateIntent = 'connect' | 'update' | 'force'

export type ManagedKnotportdAutoUpdatePlan =
  | { action: 'update' }
  | { action: 'skip'; reason: ManagedKnotportdAutoUpdateSkip }

export function planManagedKnotportdAutoUpdate(input: {
  record: KnotportdActivationRecord
  candidateVersion: string | null
  appVersion: string
  failedBefore: boolean
}): ManagedKnotportdAutoUpdatePlan {
  const { record, candidateVersion } = input
  if (!candidateVersion) {
    return { action: 'skip', reason: 'no-template' }
  }
  if (record.active === candidateVersion) {
    return { action: 'skip', reason: 'current' }
  }
  if (record.rolledBackFrom === candidateVersion) {
    return { action: 'skip', reason: 'rolled-back' }
  }
  const refusal = refuseKnotportdHostDowngrade(record, candidateVersion, input.appVersion)
  if (refusal) {
    return { action: 'skip', reason: refusal }
  }
  // A stopped host has no serving fallback; retry even after a prior failed attempt.
  if (record.active === null && record.previous !== null) {
    return { action: 'update' }
  }
  return input.failedBefore ? { action: 'skip', reason: 'failed-before' } : { action: 'update' }
}

export function planKnotportdUpdateForIntent(
  intent: KnotportdUpdateIntent,
  input: Parameters<typeof planManagedKnotportdAutoUpdate>[0]
): ManagedKnotportdAutoUpdatePlan {
  if (intent === 'force') {
    return { action: 'update' }
  }
  if (intent === 'connect') {
    return planManagedKnotportdAutoUpdate(input)
  }
  const { rolledBackFrom: _retried, ...record } = input.record
  return planManagedKnotportdAutoUpdate({ ...input, record, failedBefore: false })
}

/** Full force over an uncounted census ends terminals knotportd runs itself, so it needs a confirmation, never a bare force. */
export function managedKnotportdUpdateForce(input: {
  force?: boolean
  pastLiveTerminals?: KnotportdManagedPastLiveTerminals
  /** The caller confirmed terminals knotportd runs itself end, as CLI `--force --yes` does. */
  endInProcessTerminals?: boolean
}): KnotportdUpdateForce | undefined {
  if (input.pastLiveTerminals) {
    return input.pastLiveTerminals.uncounted ? true : 'live-terminals'
  }
  if (!input.force) {
    return input.force
  }
  return input.endInProcessTerminals === true ? true : 'live-terminals'
}

export function admitKnotportdRecordForIntent(
  intent: KnotportdUpdateIntent,
  appVersion: string
): (record: KnotportdActivationRecord, candidateVersion: string) => string | null {
  return (record, candidateVersion) =>
    knotportdUpdateSkipRefusal(
      planKnotportdUpdateForIntent(intent, {
        record,
        candidateVersion,
        appVersion,
        failedBefore: false
      }),
      record,
      candidateVersion,
      appVersion
    )
}

export function knotportdUpdateSkipRefusal(
  plan: ManagedKnotportdAutoUpdatePlan,
  record: KnotportdActivationRecord,
  candidateVersion: string,
  appVersion: string
): string | null {
  if (plan.action !== 'skip' || plan.reason === 'current') {
    return null
  }
  return plan.reason === 'rolled-back'
    ? `This host's server rolled back from ${candidateVersion}, so a connect does not activate ` +
        'it again; choose Update or Force to retry it.'
    : `Knotport ${record.activeAppVersion} last ran this host's server, newer than this ` +
        `Knotport (${appVersion}). Update Knotport to start it.`
}

/** Content hashes cannot order updates: compare Knotport versions, or for legacy hosts offer only this desktop's previously deferred build. */
export function availableManagedKnotportdUpdate(input: {
  record: KnotportdActivationRecord
  candidateVersion: string | null
  appVersion: string
  /** The build this desktop's last Update or connect deferred on this host. */
  deferredCandidateVersion: string | null
}): string | null {
  const { record, candidateVersion, appVersion } = input
  const hostAppVersion = record.activeAppVersion
  if (!candidateVersion || record.active === null || !isValidAppVersion(appVersion)) {
    return null
  }
  const ordered = hostAppVersion
    ? isValidAppVersion(hostAppVersion) && compareAppVersions(appVersion, hostAppVersion) >= 0
    : input.deferredCandidateVersion === candidateVersion
  if (!ordered) {
    return null
  }
  // Connect rules: a build the user rolled back from is not advertised again.
  const plan = planManagedKnotportdAutoUpdate({
    record,
    candidateVersion,
    appVersion,
    failedBefore: false
  })
  return plan.action === 'update' ? candidateVersion : null
}

/** Update anyway was confirmed over one incumbent build; a build activated since then voids it. */
export function admitConfirmedIncumbent(
  admit: (record: KnotportdActivationRecord, candidateVersion: string) => string | null,
  incumbentVersion: string | null
): (record: KnotportdActivationRecord, candidateVersion: string) => string | null {
  return (record, candidateVersion) =>
    record.active !== incumbentVersion
      ? "This host's server changed since the update was confirmed. Review it and update again."
      : admit(record, candidateVersion)
}
