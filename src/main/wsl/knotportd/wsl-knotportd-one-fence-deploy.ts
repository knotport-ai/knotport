/**
 * A same-version WSL connect takes one activation fence instead of two: the deploy confirms the
 * slot is installed and skips its own fence, then the wake's fence re-reads the record and starts
 * the slot if it stopped. A fence the snapshot saw held, another version active by then, or a busy
 * fence all run the full deploy and wake, as before.
 */
import type { KnotportdActivationRecord } from '../../managed-server/activation/knotportd-activation-record'
import { wakeExpectedKnotportdUnderOneFence } from '../../managed-server/lifecycle/knotportd-managed-wake'
import type {
  KnotportdDeployOptions,
  KnotportdDeployResult
} from '../../managed-server/install/knotportd-remote-deploy'
import type { KnotportdSlotOptions } from '../../managed-server/activation/knotportd-recovery-slot'

type DeployExtra = Pick<KnotportdDeployOptions, 'preRead' | 'sameVersionFencedByCaller'>

export async function deployWslKnotportdWithOneFence(
  slot: KnotportdSlotOptions,
  deploy: (extra: DeployExtra) => Promise<KnotportdDeployResult>,
  hinted: { preRead?: { record: KnotportdActivationRecord; fenceOpen: boolean } }
): Promise<{ deployed: KnotportdDeployResult; woken: boolean }> {
  if (!hinted.preRead?.fenceOpen) {
    return { deployed: await deploy(hinted), woken: false }
  }
  const first = await deploy({ ...hinted, sameVersionFencedByCaller: true })
  if (first.outcome !== 'already-active') {
    return { deployed: first, woken: false }
  }
  const wake = await wakeExpectedKnotportdUnderOneFence(slot, first.fullVersion)
  if (wake.outcome === 'replan' || wake.outcome === 'fenced') {
    // The host moved since the snapshot, so this deploy takes no hints.
    return { deployed: await deploy({}), woken: false }
  }
  if (wake.outcome === 'recovery-refused') {
    throw new Error(wake.reason)
  }
  return { deployed: first, woken: true }
}
