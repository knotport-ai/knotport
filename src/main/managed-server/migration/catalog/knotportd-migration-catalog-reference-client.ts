import { parseKnotportdMigrationCatalogReferenceAbortResult } from '../../../../shared/knotportd-migration/knotportd-migration-catalog-state'
import type {
  KnotportdMigrationCatalogReference,
  KnotportdMigrationCatalogReferenceAbortResult
} from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import { KNOTPORTD_MIGRATION_CATALOG_ABORT_BY_REFERENCE_RUNTIME_CAPABILITY } from '../../../../shared/remote-runtime/protocol/knotportd-runtime-capabilities'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  KNOTPORTD_MIGRATION_DESTINATION_UNSUPPORTED,
  sendSupportedMigrationRequest,
  type CatalogRequestOptions
} from './knotportd-migration-request'

/** Unlike migration-unsupported, this refusal cannot prove no earlier stage exists. */
export const KNOTPORTD_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED =
  'knotportd_migration_destination_abort_by_reference_unsupported:Update Knotport on this host to cancel this move.'

/** Abort by manifest identity when the full request cannot fit the sealed frame. */
export async function abortRemoteKnotportdMigrationCatalogByReference(
  pairingCode: string,
  manifest: KnotportdMigrationCatalogReference,
  options: CatalogRequestOptions = {}
): Promise<KnotportdMigrationCatalogReferenceAbortResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('knotportd_migration_pairing_code_invalid')
  }
  let supportsReference = false
  let response: RuntimeRpcResponse<unknown>
  try {
    response = await sendSupportedMigrationRequest(
      pairing,
      'knotportd.migration.abortCatalogByReference',
      { migrationId: manifest.migrationId, manifestSha256: manifest.manifestSha256 },
      options,
      false,
      null,
      (capabilities) => {
        supportsReference = capabilities.includes(
          KNOTPORTD_MIGRATION_CATALOG_ABORT_BY_REFERENCE_RUNTIME_CAPABILITY
        )
        if (!supportsReference) {
          throw new Error(KNOTPORTD_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED)
        }
      }
    )
  } catch (error) {
    // A missing method on a host that advertised it proves nothing about what it staged.
    if (
      supportsReference &&
      error instanceof Error &&
      error.message === KNOTPORTD_MIGRATION_DESTINATION_UNSUPPORTED
    ) {
      throw new Error(KNOTPORTD_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED)
    }
    throw error
  }
  if (!response.ok) {
    throw new Error(`knotportd_migration_abort_failed:${response.error.message}`)
  }
  return parseKnotportdMigrationCatalogReferenceAbortResult(response.result, manifest)
}
