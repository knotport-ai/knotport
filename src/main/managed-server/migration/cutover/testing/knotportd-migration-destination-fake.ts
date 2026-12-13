import { vi, type Mock } from 'vitest'
import type {
  KnotportdMigrationCatalogState,
  KnotportdMigrationManifest
} from '../../../../../shared/knotportd-migration/knotportd-migration-manifest'
import { parseKnotportdMigrationManifest } from '../../../../../shared/knotportd-migration/knotportd-migration-manifest-validation'
import { advertisedKnotportdMigrationDestinationCapabilities } from '../../../../knotportd/migration/knotportd-migration-destination-capabilities'
import { assertKnotportdMigrationManifestDigest } from '../../../../knotportd/migration/knotportd-migration-manifest-digest'
import type { Store } from '../../../../persistence/loading-store/store'
import type { KnotportdMigrationDestinationCatalog } from '../knotportd-migration-cutover-coordinator'

type Catalog = KnotportdMigrationDestinationCatalog

export type FakeKnotportdMigrationDestination = { commits: number } & {
  [Method in keyof Catalog]: Mock<Catalog[Method]>
}

/** Model idempotent stage and receipt-keyed commit with separate catalog state for each migration, including later deltas. */
export function fakeKnotportdMigrationDestination(): FakeKnotportdMigrationDestination {
  const states = new Map<string, 'absent' | 'staged' | 'committed'>()
  const stateOf = (manifest: Pick<KnotportdMigrationManifest, 'migrationId'>) =>
    states.get(manifest.migrationId) ?? 'absent'
  const view = (manifest: KnotportdMigrationManifest): KnotportdMigrationCatalogState => {
    const state = stateOf(manifest)
    const base = { migrationId: manifest.migrationId, manifestSha256: manifest.manifestSha256 }
    if (state === 'committed') {
      return {
        ...base,
        state,
        receipt: {
          version: 1,
          migrationId: manifest.migrationId,
          manifestSha256: manifest.manifestSha256,
          source: manifest.source,
          importedAt: '2026-10-01T00:00:00.000Z',
          repositoryIds: [],
          projectGroupIds: [],
          folderWorkspaceIds: []
        }
      }
    }
    return state === 'staged'
      ? { ...base, state, stagedAt: '2026-10-01T00:00:00.000Z', snapshotUploads: [] }
      : { ...base, state }
  }
  const destination: FakeKnotportdMigrationDestination = {
    commits: 0,
    readState: vi.fn<Catalog['readState']>(async (manifest: KnotportdMigrationManifest) =>
      view(manifest)
    ),
    stage: vi.fn<Catalog['stage']>(async (manifest: KnotportdMigrationManifest) => {
      if (stateOf(manifest) === 'absent') {
        states.set(manifest.migrationId, 'staged')
      }
      return view(manifest)
    }),
    commit: vi.fn<Catalog['commit']>(async (manifest: KnotportdMigrationManifest) => {
      if (stateOf(manifest) === 'staged') {
        states.set(manifest.migrationId, 'committed')
        destination.commits += 1
      }
      return view(manifest)
    }),
    abort: vi.fn<Catalog['abort']>(async (manifest: KnotportdMigrationManifest) => {
      const aborted = stateOf(manifest) === 'staged'
      if (aborted) {
        states.set(manifest.migrationId, 'absent')
      }
      return { ...view(manifest), aborted, ...(aborted ? {} : { durableAbsent: true as const }) }
    }),
    abortByReference: vi.fn<Catalog['abortByReference']>(async (manifest) => {
      const identity = {
        migrationId: manifest.migrationId,
        manifestSha256: manifest.manifestSha256
      }
      if (stateOf(manifest) === 'committed') {
        return { ...identity, state: 'committed', aborted: false }
      }
      const aborted = stateOf(manifest) === 'staged'
      states.delete(manifest.migrationId)
      return { ...identity, state: 'absent', aborted, durableAbsent: true }
    }),
    stageChunk: vi.fn<Catalog['stageChunk']>(),
    readCapabilities: vi.fn<Catalog['readCapabilities']>(async () => []),
    stageBlobChunk: vi.fn<Catalog['stageBlobChunk']>()
  }
  return destination
}

/** A host server's real import, behind manifests sent as the RPC handler receives them. */
export function storeBackedKnotportdMigrationDestination(server: Store): Catalog {
  const sent = (manifest: KnotportdMigrationManifest): KnotportdMigrationManifest => {
    const raw = JSON.parse(JSON.stringify(manifest))
    assertKnotportdMigrationManifestDigest(raw)
    return parseKnotportdMigrationManifest(raw)
  }
  return {
    readState: async (manifest) => server.getKnotportdMigrationCatalogState(sent(manifest)),
    stage: async (manifest) => server.stageKnotportdMigrationCatalog(sent(manifest)),
    commit: async (manifest) => server.commitStagedKnotportdMigrationCatalog(sent(manifest)),
    abort: async (manifest) => {
      const result = server.abortStagedKnotportdMigrationCatalog(sent(manifest))
      return result.aborted ? result : { ...result, durableAbsent: true as const }
    },
    abortByReference: async (reference) =>
      server.abortStagedKnotportdMigrationCatalogByReference(reference),
    stageChunk: async (request) => server.stageKnotportdMigrationSnapshotChunk(request),
    readCapabilities: async () => advertisedKnotportdMigrationDestinationCapabilities(),
    stageBlobChunk: async (request) => server.stageKnotportdMigrationBlobChunk(request)
  }
}
