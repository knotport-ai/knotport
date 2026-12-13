import type { KnotportdManagedDeferral } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import type { KnotportdActivationRecord } from '../activation/knotportd-activation-record'

type RecordedDeferral = KnotportdManagedDeferral & { deferredAt: string }

/** Which activation a host is on: a version alone repeats when a host moves away and back. */
export type KnotportdIncumbent = Pick<KnotportdActivationRecord, 'active' | 'activatedAt'>

type StoredDeferral = RecordedDeferral & {
  /** The host's activation when the deferral was recorded. */
  incumbentAtDeferral: KnotportdIncumbent
}

const deferrals = new Map<string, StoredDeferral>()

export function recordManagedKnotportdUpdateDeferral(
  environmentId: string,
  deferral: KnotportdManagedDeferral,
  incumbent: KnotportdIncumbent,
  now = new Date()
): void {
  deferrals.set(environmentId, {
    ...deferral,
    deferredAt: now.toISOString(),
    incumbentAtDeferral: { active: incumbent.active, activatedAt: incumbent.activatedAt }
  })
}

export function clearManagedKnotportdUpdateDeferral(environmentId: string): void {
  deferrals.delete(environmentId)
}

/** Forget a deferral once the host's activation moves, since it described a host state that is gone
 *  (builds of one release differ only by an unorderable content hash, #38400), or once its candidate
 *  is the build the host runs, since nothing is left to update. */
export function currentManagedKnotportdUpdateDeferral(
  environmentId: string,
  incumbent: KnotportdIncumbent
): RecordedDeferral | null {
  const stored = deferrals.get(environmentId)
  if (!stored) {
    return null
  }
  const { incumbentAtDeferral, ...deferral } = stored
  if (
    incumbent.active === deferral.candidateVersion ||
    incumbentAtDeferral.active !== incumbent.active ||
    incumbentAtDeferral.activatedAt !== incumbent.activatedAt
  ) {
    clearManagedKnotportdUpdateDeferral(environmentId)
    return null
  }
  return deferral
}
