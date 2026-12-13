import type { KnotportdMigrationManifest } from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import {
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES,
  REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES
} from '../../../../shared/remote-runtime/remote-runtime-memory-limits'
import { describeOversizedKnotportdMigrationPayload } from './knotportd-migration-payload-capacity'

/** The largest catalog-request params that still fit the host's sealed inbound frame. */
export const KNOTPORTD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES =
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES - REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES

/** Reject oversized manifest requests before fencing: stage/state/full abort would all exceed the sealed frame and close its socket. */
export function assertKnotportdMigrationRequestFits(params: {
  manifest: KnotportdMigrationManifest
}): void {
  if (!knotportdMigrationRequestFits(params)) {
    throw new Error(
      describeOversizedKnotportdMigrationPayload(
        params.manifest.payload,
        KNOTPORTD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES
      )
    )
  }
}

export function knotportdMigrationRequestFits(params: {
  manifest: KnotportdMigrationManifest
}): boolean {
  return (
    Buffer.byteLength(JSON.stringify(params), 'utf8') <=
    KNOTPORTD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES
  )
}
