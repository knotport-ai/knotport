/** A slot this connect uploaded whose candidate then failed its start check is deleted, so the next connect re-uploads it instead of relaunching the same broken bytes. */
import { readKnotportdActivationRecord } from '../../managed-server/activation/knotportd-activation-record-store'
import { knotportdGcPinnedDirNames } from '../../managed-server/activation/knotportd-activation-record'
import {
  probeKnotportdSlotReadiness,
  provenLiveDaemonVersion
} from '../../managed-server/lifecycle/knotportd-managed-version-gc'
import { withKnotportdActivationLock } from '../../managed-server/activation/knotportd-activation-lock'
import { removeRemoteInstallVersionDir } from '../../managed-server/install/remote-install-gc'
import {
  KNOTPORTD_INSTALL_MODEL,
  remoteInstallDirName
} from '../../managed-server/install/remote-install-model'
import { readKnotportdGcTransactionPins } from '../../managed-server/activation/knotportd-gc-transaction-pins'
import {
  knotportdSlotDir,
  type KnotportdSlotOptions
} from '../../managed-server/activation/knotportd-recovery-slot'
import type { KnotportdDeployResult } from '../../managed-server/install/knotportd-remote-deploy'
import { isWslKnotportdSlotInUse } from './wsl-knotportd-slot-process-probe'

export async function removeFailedFreshWslKnotportdInstall(
  slot: KnotportdSlotOptions,
  deployed: KnotportdDeployResult
): Promise<void> {
  if (
    deployed.outcome !== 'installed-not-activated' ||
    !deployed.startCheckFailed ||
    !deployed.freshlyInstalled
  ) {
    return
  }
  const version = deployed.fullVersion
  try {
    // Under the activation fence, so no activator can preflight or launch this slot meanwhile.
    const outcome = await withKnotportdActivationLock(
      slot,
      async () => {
        if (!(await mayRemove(slot, version))) {
          return 'pinned'
        }
        const removed = await removeRemoteInstallVersionDir(
          slot.conn,
          KNOTPORTD_INSTALL_MODEL,
          knotportdSlotDir(slot, version),
          slot.host,
          { isDirLive: (dir) => isWslKnotportdSlotInUse(slot, dir) }
        )
        return removed ? 'removed' : 'in-use'
      },
      () => 'fenced'
    )
    console.warn(
      outcome === 'removed'
        ? `[wsl-knotportd] Removed knotportd ${version}, which failed its start check after install.`
        : `[wsl-knotportd] Kept failed knotportd ${version} (${outcome}): it may still be in use.`
    )
  } catch (error) {
    // The connect already failed; a cleanup error must not replace its reason.
    console.warn(`[wsl-knotportd] Could not remove failed knotportd ${version}:`, error)
  }
}

/** The GC's pins: active, rollback target, the active daemon's build and any journaled slot. */
async function mayRemove(slot: KnotportdSlotOptions, version: string): Promise<boolean> {
  const dirName = remoteInstallDirName(KNOTPORTD_INSTALL_MODEL, version)
  const record = await readKnotportdActivationRecord(slot)
  // Nothing active serves terminals; a daemon the rejected candidate left here is caught by the process probe.
  const liveDaemonVersion = record.active
    ? provenLiveDaemonVersion(await probeKnotportdSlotReadiness(slot, record.active))
    : null
  if (liveDaemonVersion === undefined) {
    return false
  }
  if (knotportdGcPinnedDirNames(record, liveDaemonVersion).includes(dirName)) {
    return false
  }
  const transaction = await readKnotportdGcTransactionPins(slot, { callerHoldsFence: true })
  return transaction.state === 'pinned' && !transaction.dirNames.includes(dirName)
}
