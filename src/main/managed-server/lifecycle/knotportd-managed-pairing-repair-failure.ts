export const KNOTPORTD_PAIRING_REPAIR_FAILED_CODE = 'knotportd_pairing_repair_failed'

export class KnotportdManagedPairingRepairFailedError extends Error {
  readonly code = KNOTPORTD_PAIRING_REPAIR_FAILED_CODE
  constructor(reason: string) {
    super(
      `${KNOTPORTD_PAIRING_REPAIR_FAILED_CODE}: the Knotport server on this host no longer accepts this ` +
        `computer, and Knotport couldn't pair with it again over SSH: ${reason}. Nothing on the host ` +
        `was stopped; its terminals can't be verified until Knotport pairs again. Connect again to retry.`
    )
    this.name = 'KnotportdManagedPairingRepairFailedError'
  }
}
