import type {
  KnotportdMigrationCatalogAbortResult,
  KnotportdMigrationCatalogReference,
  KnotportdMigrationCatalogReferenceAbortResult,
  KnotportdMigrationCatalogState,
  KnotportdMigrationManifest
} from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import type {
  KnotportdMigrationSnapshotChunkRequest,
  KnotportdMigrationSnapshotChunkResult
} from '../../../../shared/knotportd-migration/knotportd-migration-scrollback'
import type {
  KnotportdMigrationBlobChunkRequest,
  KnotportdMigrationBlobChunkResult,
  KnotportdMigrationBlobDescriptor
} from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import {
  abortStagedKnotportdMigrationCatalogByReferenceDurably,
  abortStagedKnotportdMigrationCatalogDurably,
  commitStagedKnotportdMigrationCatalogDurably,
  getKnotportdMigrationCatalogState,
  stageKnotportdMigrationCatalogDurably
} from './knotportd-migration-catalog-import'
import { KnotportRuntimeWithTerminalTurnStops } from '../../terminal/stop/terminal-turn-stop-request'
import type { RuntimeStore } from '../../construction/runtime-store-contract'

type MigrationStoreKey =
  | 'stageKnotportdMigrationCatalog'
  | 'commitStagedKnotportdMigrationCatalog'
  | 'stageKnotportdMigrationSnapshotChunk'
  | 'stageKnotportdMigrationBlobChunk'
  | 'abortStagedKnotportdMigrationCatalog'
  | 'abortStagedKnotportdMigrationCatalogByReference'
  | 'getKnotportdMigrationCatalogState'
  | 'flushPendingOrThrowAsync'

export abstract class KnotportRuntimeWithMigrationCatalog extends KnotportRuntimeWithTerminalTurnStops {
  async stageKnotportdMigrationCatalog(
    manifest: KnotportdMigrationManifest,
    options: { signal?: AbortSignal } = {}
  ): Promise<KnotportdMigrationCatalogState> {
    return stageKnotportdMigrationCatalogDurably({
      store: this.requireMigrationStore(
        'stageKnotportdMigrationCatalog',
        'flushPendingOrThrowAsync'
      ),
      manifest,
      signal: options.signal
    })
  }

  async commitStagedKnotportdMigrationCatalog(
    manifest: KnotportdMigrationManifest,
    options: {
      signal?: AbortSignal
      expectedBlobs?: readonly KnotportdMigrationBlobDescriptor[]
    } = {}
  ): Promise<KnotportdMigrationCatalogState> {
    return commitStagedKnotportdMigrationCatalogDurably({
      store: this.requireMigrationStore(
        'commitStagedKnotportdMigrationCatalog',
        'flushPendingOrThrowAsync'
      ),
      manifest,
      signal: options.signal,
      expectedBlobs: options.expectedBlobs,
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells,
      onDurableCommit: () => {
        this.invalidateResolvedWorktreeCache()
        this.notifyReposChanged()
      }
    })
  }

  stageKnotportdMigrationSnapshotChunk(
    request: KnotportdMigrationSnapshotChunkRequest
  ): KnotportdMigrationSnapshotChunkResult {
    // SAFETY: The virtual Store may differ from the checked Store; preserve its native failure.
    return this.requireMigrationStore('stageKnotportdMigrationSnapshotChunk')
      .stageKnotportdMigrationSnapshotChunk!(request)
  }

  stageKnotportdMigrationBlobChunk(
    request: KnotportdMigrationBlobChunkRequest
  ): KnotportdMigrationBlobChunkResult {
    // SAFETY: The virtual Store may differ from the checked Store; preserve its native failure.
    return this.requireMigrationStore('stageKnotportdMigrationBlobChunk')
      .stageKnotportdMigrationBlobChunk!(request)
  }

  async abortStagedKnotportdMigrationCatalog(
    manifest: KnotportdMigrationManifest,
    options: { signal?: AbortSignal } = {}
  ): Promise<KnotportdMigrationCatalogAbortResult> {
    return abortStagedKnotportdMigrationCatalogDurably({
      store: this.requireMigrationStore(
        'abortStagedKnotportdMigrationCatalog',
        'flushPendingOrThrowAsync'
      ),
      manifest,
      signal: options.signal
    })
  }

  async abortStagedKnotportdMigrationCatalogByReference(
    reference: KnotportdMigrationCatalogReference,
    options: { signal?: AbortSignal } = {}
  ): Promise<KnotportdMigrationCatalogReferenceAbortResult> {
    return abortStagedKnotportdMigrationCatalogByReferenceDurably({
      store: this.requireMigrationStore(
        'abortStagedKnotportdMigrationCatalogByReference',
        'flushPendingOrThrowAsync'
      ),
      reference,
      signal: options.signal
    })
  }

  getKnotportdMigrationCatalogState(
    manifest: KnotportdMigrationManifest
  ): KnotportdMigrationCatalogState {
    return getKnotportdMigrationCatalogState({
      store: this.requireMigrationStore('getKnotportdMigrationCatalogState'),
      manifest,
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
    })
  }

  /** Install deferred migrated history after host-shell discovery; unanswered inventory retries on the next catalog query. */
  async installPendingKnotportdMigrationShellHistory(): Promise<void> {
    const store = this.store
    // Every daemon start calls this; no pending blobs must cost no inventory.
    if (
      !store?.installPendingKnotportdMigrationReceivedBlobs ||
      !store.hasPendingKnotportdMigrationShellHistory?.()
    ) {
      return
    }
    // Inventory first to find restart-surviving shells; real worktrees preserve their restored orchestration receipts.
    if (
      this.ptyController?.listProcesses &&
      !(await this.refreshPtyWorktreeRecordsWithControllerInventory([
        ...(await this.getResolvedWorktreeMap()).values()
      ]))
    ) {
      console.warn(
        '[knotportd-migration] shell history waits: the terminal inventory did not answer'
      )
      return
    }
    store.installPendingKnotportdMigrationReceivedBlobs({
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
    })
  }

  override onPtyExit(
    ...args: Parameters<KnotportRuntimeWithTerminalTurnStops['onPtyExit']>
  ): ReturnType<KnotportRuntimeWithTerminalTurnStops['onPtyExit']> {
    const worktreeId = this.ptysById.get(args[0])?.worktreeId
    const result = super.onPtyExit(...args)
    if (worktreeId) {
      try {
        this.store?.installDeferredKnotportdMigrationShellHistory?.(worktreeId, {
          worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
        })
      } catch (error) {
        console.error('[knotportd-migration] installing deferred shell history failed:', error)
      }
    }
    return result
  }

  // Migrated history belongs here; same-id SSH twins never write it.
  private readonly migrationWorktreeHasLiveShells = (worktreeId: string): boolean =>
    this.getLivePtyIdsForWorktree(worktreeId, 'every', undefined, { resolvedConnectionId: null })
      .size > 0

  // Check the captured Store, not a potentially different virtual return.
  private requireMigrationStore(...methods: MigrationStoreKey[]): RuntimeStore {
    const store = this.store
    if (!store || methods.some((method) => typeof store[method] !== 'function')) {
      throw new Error('runtime_unavailable')
    }
    return this.requireStore()
  }
}
