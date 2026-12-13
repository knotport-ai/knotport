/** Pair with an already-running foreign build before considering update; an unpaired first deploy cannot census its terminals. */
import type { ServeReadiness } from '../../server/serve-readiness'
import type { KnotportdManagedDeferral } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { knotportdActivationFenceRefusal } from './knotportd-activation-fence-hold'
import {
  KnotportdActiveReadinessError,
  probeActiveKnotportdReadiness
} from './knotportd-active-readiness'
import type { KnotportdActivationRecord } from './knotportd-activation-record'
import { readKnotportdActivationRecord } from './knotportd-activation-record-store'
import { wakeStoppedManagedKnotportd } from '../lifecycle/knotportd-managed-wake'
import { resolveKnotportdSlotIdentity, type KnotportdSlotOptions } from './knotportd-recovery-slot'

export type KnotportdRunningAdoption = {
  version: string
  readiness: ServeReadiness
  /** Reads the adopted slot's readiness again, e.g. after it rebinds its port. */
  reprobe: () => Promise<ServeReadiness>
}

/** No foreign activation returns null for normal deploy. A held peer fence defers: deploying without pairing would only fail census (#28833). */
export async function adoptRunningKnotportdVersion(
  slot: KnotportdSlotOptions,
  record: KnotportdActivationRecord,
  localVersion: string,
  retryClearedFence = true
): Promise<KnotportdRunningAdoption | KnotportdManagedDeferral | null> {
  if (!record.active || record.active === localVersion) {
    return null
  }
  // Wake only on proven server exit; idle stops leave daemon terminals alive.
  const wake = await wakeStoppedManagedKnotportd(slot)
  switch (wake.outcome) {
    // Another desktop stopped it meanwhile; the deploy's own gates decide.
    case 'not-activated':
      return null
    case 'fenced': {
      // E.g. another desktop starting it after a reboot; a later connect pairs with it.
      const { cleared, ...refusal } = await knotportdActivationFenceRefusal(slot, 'server start')
      if (cleared && retryClearedFence) {
        return adoptRunningKnotportdVersion(slot, record, localVersion, false)
      }
      return { outcome: 'deferred', candidateVersion: localVersion, ...refusal, forceable: false }
    }
    case 'unverifiable':
      throw new KnotportdActiveReadinessError(
        'unverifiable',
        `Knotport ${record.active} runs this host's server, but its process state is unverifiable, ` +
          'so it was left as it is. Try connecting again.'
      )
    case 'recovery-refused':
      throw new Error(wake.reason)
    case 'serving':
    case 'started':
      break
  }
  // Re-read activation because wake follows peer changes to the current record.
  const active = (await readKnotportdActivationRecord(slot)).active
  if (!active || active === localVersion) {
    return null
  }
  const identity = await resolveKnotportdSlotIdentity(slot, active)
  const reprobe = () =>
    probeActiveKnotportdReadiness(
      { ...slot, remoteInstallDir: identity.remoteDir },
      { buildHash: identity.buildHash, fullVersion: identity.version }
    )
  return { version: active, readiness: await reprobe(), reprobe }
}
