import type { z } from 'zod'
import {
  KnotportdMigrationCatalogParams,
  KnotportdMigrationCatalogReferenceParams,
  KnotportdMigrationCommitCatalogParams
} from '../../../../../shared/rpc-contract/host-management/knotportd-migration-params'
import { parseKnotportdMigrationManifest } from '../../../../../shared/knotportd-migration/knotportd-migration-manifest-validation'
import { KnotportdMigrationSnapshotChunkRequestSchema } from '../../../../../shared/knotportd-migration/knotportd-migration-scrollback'
import { KnotportdMigrationBlobChunkRequestSchema } from '../../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import { assertKnotportdMigrationManifestDigest } from '../../../../knotportd/migration/knotportd-migration-manifest-digest'
import { assertKnotportdMigrationSourceServedHere } from '../../../../knotportd/migration/knotportd-migration-wsl-destination'
import { defineMethod, type RpcContext } from '../../core'

export const KNOTPORTD_MIGRATION_METHODS = [
  defineMethod({
    name: 'knotportd.migration.stageCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: KnotportdMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageKnotportdMigrationCatalog(migrationManifest(params), {
        signal: context.signal
      })
    }
  }),
  defineMethod({
    name: 'knotportd.migration.commitCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: KnotportdMigrationCommitCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.commitStagedKnotportdMigrationCatalog(migrationManifest(params), {
        signal: context.signal,
        ...(params.expectedBlobs ? { expectedBlobs: params.expectedBlobs } : {})
      })
    }
  }),
  defineMethod({
    name: 'knotportd.migration.stageSnapshotChunk',
    permission: 'host-admin',
    share: 'not-shared',
    params: KnotportdMigrationSnapshotChunkRequestSchema,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageKnotportdMigrationSnapshotChunk(params)
    }
  }),
  // A separate method, not a field on stageSnapshotChunk: an older host would strip the field and
  // stage the bytes as a snapshot.
  defineMethod({
    name: 'knotportd.migration.stageBlobChunk',
    permission: 'host-admin',
    share: 'not-shared',
    params: KnotportdMigrationBlobChunkRequestSchema,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageKnotportdMigrationBlobChunk(params)
    }
  }),
  defineMethod({
    name: 'knotportd.migration.abortCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: KnotportdMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.abortStagedKnotportdMigrationCatalog(migrationManifest(params), {
        signal: context.signal
      })
    }
  }),
  // Why a reference: a source fenced on a manifest no request can carry must still be releasable.
  defineMethod({
    name: 'knotportd.migration.abortCatalogByReference',
    permission: 'host-admin',
    share: 'not-shared',
    params: KnotportdMigrationCatalogReferenceParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.abortStagedKnotportdMigrationCatalogByReference(params, {
        signal: context.signal
      })
    }
  }),
  defineMethod({
    name: 'knotportd.migration.catalogState',
    permission: 'host-admin',
    share: 'not-shared',
    params: KnotportdMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.getKnotportdMigrationCatalogState(migrationManifest(params))
    }
  })
]

function migrationManifest(params: z.infer<typeof KnotportdMigrationCatalogParams>) {
  const manifest = parseKnotportdMigrationManifest(params.manifest)
  // Raw, not parsed: parsing drops fields this host predates, which a newer client signed.
  assertKnotportdMigrationManifestDigest(params.manifest)
  assertKnotportdMigrationSourceServedHere(manifest.source)
  return manifest
}

function requireMigrationRuntimeClient(context: RpcContext): void {
  if (context.clientKind !== 'runtime' || !context.pairedDeviceId) {
    throw new Error('knotportd_migration_runtime_client_required')
  }
}
