import { hasModernAutomationLaunchSetup } from '../../../../shared/automations/launch/automation-launch-setup'
import { automationCanonicalLaunchSetup } from '../../../../shared/automations/launch/automation-canonical-launch-setup'
import { AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY } from '../../../../shared/automations/automation-runtime-capabilities'
import {
  parseKnotportdMigrationCatalogAbortResult,
  parseKnotportdMigrationCatalogState
} from '../../../../shared/knotportd-migration/knotportd-migration-catalog-state'

import type {
  KnotportdMigrationCatalogAbortResult,
  KnotportdMigrationCatalogState,
  KnotportdMigrationManifest
} from '../../../../shared/knotportd-migration/knotportd-migration-manifest'

import {
  findUnsupportedMigrationBlobKind,
  knotportdMigrationBlobKindUnsupportedBlocker
} from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'

import type { KnotportdMigrationBlobDescriptor } from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import { knotportdMigrationManifestBlobs } from '../../../../shared/knotportd-migration/knotportd-migration-automation-run-history'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import { assertKnotportdMigrationRequestFits } from './knotportd-migration-request-budget'
import { hasExtraAgentArgs } from '../../../../shared/agent-launch/startup/automation-extra-agent-args'
import { requiredKnotportdMigrationSourceCapability } from '../../../../shared/knotportd-migration/knotportd-migration-source-kind'
import type { CatalogRequestOptions } from './knotportd-migration-request'
import { sendSupportedMigrationRequest } from './knotportd-migration-request'

type KnotportdCatalogMigrationOperation = 'abort' | 'commit' | 'stage' | 'state'

const METHOD_BY_OPERATION: Record<KnotportdCatalogMigrationOperation, string> = {
  abort: 'knotportd.migration.abortCatalog',
  commit: 'knotportd.migration.commitCatalog',
  stage: 'knotportd.migration.stageCatalog',
  state: 'knotportd.migration.catalogState'
}

export function stageRemoteKnotportdMigrationCatalog(
  pairingCode: string,
  manifest: KnotportdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<KnotportdMigrationCatalogState> {
  return requestCatalogState(pairingCode, 'stage', manifest, options)
}

/** Expected blobs make the destination refuse incomplete commits. */
export async function commitRemoteKnotportdMigrationCatalog(
  pairingCode: string,
  manifest: KnotportdMigrationManifest,
  options: CatalogRequestOptions & {
    expectedBlobs?: readonly KnotportdMigrationBlobDescriptor[]
  } = {}
): Promise<KnotportdMigrationCatalogState> {
  const result = await request(pairingCode, 'commit', manifest, options, options.expectedBlobs)
  return parseKnotportdMigrationCatalogState(result, manifest)
}

export function readRemoteKnotportdMigrationCatalogState(
  pairingCode: string,
  manifest: KnotportdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<KnotportdMigrationCatalogState> {
  return requestCatalogState(pairingCode, 'state', manifest, options)
}

export async function abortRemoteKnotportdMigrationCatalog(
  pairingCode: string,
  manifest: KnotportdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<KnotportdMigrationCatalogAbortResult> {
  const result = await request(pairingCode, 'abort', manifest, options)
  const parsed = parseKnotportdMigrationCatalogAbortResult(result, manifest)
  // Older already-absent replies prove no durability, unlike real aborts.
  if (parsed.state === 'absent' && !parsed.aborted && parsed.durableAbsent !== true) {
    throw new Error('knotportd_migration_abort_durability_unverifiable:destination_update_required')
  }
  return parsed
}

async function requestCatalogState(
  pairingCode: string,
  operation: Exclude<KnotportdCatalogMigrationOperation, 'abort'>,
  manifest: KnotportdMigrationManifest,
  options: CatalogRequestOptions
): Promise<KnotportdMigrationCatalogState> {
  const result = await request(pairingCode, operation, manifest, options)
  return parseKnotportdMigrationCatalogState(result, manifest)
}

async function request(
  pairingCode: string,
  operation: KnotportdCatalogMigrationOperation,
  manifest: KnotportdMigrationManifest,
  options: CatalogRequestOptions,
  expectedBlobs: readonly KnotportdMigrationBlobDescriptor[] = []
): Promise<unknown> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('knotportd_migration_pairing_code_invalid')
  }
  // Preserve exact { manifest } wire shape for blob-free and SSH moves.
  const params = expectedBlobs.length > 0 ? { manifest, expectedBlobs } : { manifest }
  // Validation-size limits can exceed sealed-frame capacity; reject before the host closes the socket.
  assertKnotportdMigrationRequestFits(params)
  const imports = operation === 'stage' || operation === 'commit'
  const carriesExtraAgentArgs =
    imports &&
    (manifest.payload.dormantState?.automations ?? []).some((automation) =>
      hasExtraAgentArgs(automation.extraAgentArgs)
    )
  // An older host would drop the blob a manifest names and import without its rows.
  const requiredBlobs = imports
    ? [...expectedBlobs, ...knotportdMigrationManifestBlobs(manifest)]
    : expectedBlobs
  const response = await sendSupportedMigrationRequest(
    pairing,
    METHOD_BY_OPERATION[operation],
    params,
    options,
    carriesExtraAgentArgs,
    // Recheck source capabilities on every operation; older hosts may misparse non-SSH sources.
    requiredKnotportdMigrationSourceCapability(manifest.source),
    // Hosts without blob capability would strip expectedBlobs and commit unchecked.
    (capabilities) => {
      if (
        imports &&
        (manifest.payload.dormantState?.automations ?? []).some((automation) =>
          hasModernAutomationLaunchSetup(automationCanonicalLaunchSetup(automation))
        ) &&
        !capabilities.includes(AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY)
      ) {
        throw new Error(
          'Update Knotport on the destination host to keep automation agent launch settings.'
        )
      }
      const unsupported = findUnsupportedMigrationBlobKind(requiredBlobs, capabilities)
      if (unsupported) {
        throw new Error(knotportdMigrationBlobKindUnsupportedBlocker(unsupported))
      }
    }
  )
  if (!response.ok) {
    throw new Error(`knotportd_migration_${operation}_failed:${response.error.message}`)
  }
  return response.result
}
