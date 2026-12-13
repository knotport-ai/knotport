// Export copies of relay-hosted SSH state without mutating source rows.
import {
  KNOTPORTD_MIGRATION_SCROLLBACK_CHUNK_BYTES,
  type KnotportdMigrationTerminalScrollbackSnapshot
} from '../../../../../shared/knotportd-migration/knotportd-migration-scrollback'
import type {
  KnotportdMigrationCatalogPayload,
  KnotportdMigrationDormantStatePayload,
  KnotportdMigrationManifest,
  KnotportdMigrationManifestSource
} from '../../../../../shared/knotportd-migration/knotportd-migration-manifest'
import { assertKnotportdMigrationManifestDigest } from '../../../../knotportd/migration/knotportd-migration-manifest-digest'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import {
  collectKnotportdMigrationUntransferredDependencyCensus,
  type KnotportdMigrationSourceDependencyCensus
} from '../sessions/knotportd-source-dependency-census'
import {
  collectKnotportdMigrationSourceDormantState,
  type KnotportdMigrationSourceDormantInspection
} from '../dormancy/knotportd-source-dormant-state'
import { readKnotportdMigrationSourceScrollbackChunk } from '../scrollback/knotportd-source-scrollback-state'
import {
  createKnotportdMigrationDeltaView,
  type KnotportdMigrationDeltaView
} from './knotportd-source-delta-view'
import { syncKnotportdMigrationScrollbackRetention } from '../scrollback/knotportd-source-scrollback-retention'
import { createKnotportdMigrationLeaveBehindView } from './knotportd-source-leave-behind-view'
import {
  collectKnotportdMigrationSourceDrafts,
  type KnotportdMigrationSourceDrafts
} from '../worktrees/knotportd-source-draft-rename'

type KnotportdSourceExportRuntime = Pick<
  StoreRuntimeState,
  'state' | 'terminalScrollbackSnapshotStorage' | 'retainedScrollbackRefsByMigrationId'
>

const knotportdSourceExportContext = Symbol('KnotportdSourceExportPersistence')

export class KnotportdSourceExportPersistence {
  readonly [knotportdSourceExportContext]: KnotportdSourceExportRuntime

  constructor(runtime: KnotportdSourceExportRuntime) {
    this[knotportdSourceExportContext] = runtime
  }

  collectKnotportdMigrationSourceDormantState(
    source: KnotportdMigrationManifestSource,
    catalog: KnotportdMigrationCatalogPayload,
    destinationEnvironmentId?: string
  ): KnotportdMigrationDormantStatePayload {
    const runtime = this[knotportdSourceExportContext]
    return collectKnotportdMigrationSourceDormantState(
      runtime.state,
      source,
      catalog,
      runtime.terminalScrollbackSnapshotStorage,
      destinationEnvironmentId
    ).payload
  }

  /** The export plus what it could not carry, for a move that must refuse rather than drop rows. */
  inspectKnotportdMigrationSourceDormantState(
    source: KnotportdMigrationManifestSource,
    catalog: KnotportdMigrationCatalogPayload,
    destinationEnvironmentId?: string,
    daemonHistoryLeaf?: (tabId: string, leafId: string) => boolean
  ): KnotportdMigrationSourceDormantInspection {
    const runtime = this[knotportdSourceExportContext]
    return collectKnotportdMigrationSourceDormantState(
      runtime.state,
      source,
      catalog,
      runtime.terminalScrollbackSnapshotStorage,
      destinationEnvironmentId,
      daemonHistoryLeaf
    )
  }

  collectKnotportdMigrationSourceDrafts(
    manifest: KnotportdMigrationManifest
  ): KnotportdMigrationSourceDrafts {
    return collectKnotportdMigrationSourceDrafts(this[knotportdSourceExportContext].state, manifest)
  }

  createKnotportdMigrationDeltaView(
    moved: KnotportdMigrationManifest
  ): KnotportdMigrationDeltaView {
    return createKnotportdMigrationDeltaView(this[knotportdSourceExportContext], moved)
  }

  /** Preview "Move anyway" without recording consent. */
  createKnotportdMigrationLeaveBehindView(targetId: string): KnotportdMigrationDeltaView {
    return createKnotportdMigrationLeaveBehindView(this[knotportdSourceExportContext], targetId)
  }

  inspectKnotportdMigrationUntransferredDependencies(
    manifest: KnotportdMigrationManifest
  ): KnotportdMigrationSourceDependencyCensus {
    const runtime = this[knotportdSourceExportContext]
    return collectKnotportdMigrationUntransferredDependencyCensus(
      runtime.state,
      manifest,
      runtime.terminalScrollbackSnapshotStorage
    )
  }

  /** Retain unfinished migrations' snapshots even if their tabs close. */
  syncKnotportdMigrationScrollbackRetention(pending: readonly KnotportdMigrationManifest[]): void {
    syncKnotportdMigrationScrollbackRetention(this[knotportdSourceExportContext], pending)
  }

  /** Verify snapshot bytes against the signed manifest so changed buffers cannot be transferred. */
  readKnotportdMigrationSourceSnapshotChunk(
    manifest: KnotportdMigrationManifest,
    ref: string,
    offset: number
  ): { bytesBase64: string; totalBytes: number; eof: boolean } {
    assertKnotportdMigrationManifestDigest(manifest)
    const descriptor: KnotportdMigrationTerminalScrollbackSnapshot | undefined =
      manifest.payload.dormantState?.terminalScrollbackSnapshots?.find((entry) => entry.ref === ref)
    if (!descriptor) {
      throw new Error('knotportd_migration_source_snapshot_unknown')
    }
    const runtime = this[knotportdSourceExportContext]
    return readKnotportdMigrationSourceScrollbackChunk({
      state: runtime.state,
      descriptor,
      retained: [...runtime.retainedScrollbackRefsByMigrationId.values()].some((refs) =>
        refs.has(ref)
      ),
      offset,
      length: KNOTPORTD_MIGRATION_SCROLLBACK_CHUNK_BYTES,
      storage: runtime.terminalScrollbackSnapshotStorage
    })
  }
}
