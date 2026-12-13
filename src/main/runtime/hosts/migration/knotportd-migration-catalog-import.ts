import type {
  KnotportdMigrationCatalogAbortResult,
  KnotportdMigrationCatalogReference,
  KnotportdMigrationCatalogReferenceAbortResult,
  KnotportdMigrationCatalogState,
  KnotportdMigrationManifest
} from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import type { KnotportdMigrationBlobDescriptor } from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import type { Store } from '../../../persistence/loading-store/store'

/** A moved history waits while a shell runs in its worktree: that shell would overwrite it. */
type WorktreeHasLiveShells = (worktreeId: string) => boolean

type KnotportdMigrationCatalogFlushStore = Partial<Pick<Store, 'flushPendingOrThrowAsync'>>
type KnotportdMigrationCatalogStageStore = KnotportdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'stageKnotportdMigrationCatalog'>>
type KnotportdMigrationCatalogCommitStore = KnotportdMigrationCatalogFlushStore &
  Partial<
    Pick<Store, 'commitStagedKnotportdMigrationCatalog' | 'installKnotportdMigrationReceivedBlobs'>
  >
type KnotportdMigrationCatalogAbortStore = KnotportdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'abortStagedKnotportdMigrationCatalog'>>
type KnotportdMigrationCatalogAbortByReferenceStore = KnotportdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'abortStagedKnotportdMigrationCatalogByReference'>>

export async function stageKnotportdMigrationCatalogDurably(args: {
  store: KnotportdMigrationCatalogStageStore
  manifest: KnotportdMigrationManifest
  signal?: AbortSignal
}): Promise<KnotportdMigrationCatalogState> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.stageKnotportdMigrationCatalog!(args.manifest)
  await flushMigrationState(args.store, args.signal)
  return result
}

export async function commitStagedKnotportdMigrationCatalogDurably(args: {
  store: KnotportdMigrationCatalogCommitStore
  manifest: KnotportdMigrationManifest
  signal?: AbortSignal
  expectedBlobs?: readonly KnotportdMigrationBlobDescriptor[]
  onDurableCommit: () => void
  worktreeHasLiveShells?: WorktreeHasLiveShells
}): Promise<KnotportdMigrationCatalogState> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.commitStagedKnotportdMigrationCatalog!(
    args.manifest,
    args.expectedBlobs ? { expectedBlobs: args.expectedBlobs } : {}
  )
  await flushMigrationState(args.store, args.signal)
  args.onDurableCommit()
  installReceivedBlobs(args.store, args.manifest, args.worktreeHasLiveShells)
  return result
}

/** After the durable commit, on its retries and state queries; the store load retries too. */
function installReceivedBlobs(
  store: Partial<Pick<Store, 'installKnotportdMigrationReceivedBlobs'>>,
  manifest: KnotportdMigrationManifest,
  worktreeHasLiveShells: WorktreeHasLiveShells | undefined
): void {
  try {
    store.installKnotportdMigrationReceivedBlobs?.(manifest, { worktreeHasLiveShells })
  } catch (error) {
    // The catalog is committed; a failed install keeps its blob for the next retry.
    console.error('[knotportd-migration] installing received blobs failed:', error)
  }
}

export async function abortStagedKnotportdMigrationCatalogDurably(args: {
  store: KnotportdMigrationCatalogAbortStore
  manifest: KnotportdMigrationManifest
  signal?: AbortSignal
}): Promise<KnotportdMigrationCatalogAbortResult> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.abortStagedKnotportdMigrationCatalog!(args.manifest)
  // An already-absent retry may follow an in-memory abort whose flush failed.
  if (result.state === 'absent') {
    await flushMigrationState(args.store, args.signal)
    return { ...result, durableAbsent: true }
  }
  return result
}

export async function abortStagedKnotportdMigrationCatalogByReferenceDurably(args: {
  store: KnotportdMigrationCatalogAbortByReferenceStore
  reference: KnotportdMigrationCatalogReference
  signal?: AbortSignal
}): Promise<KnotportdMigrationCatalogReferenceAbortResult> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.abortStagedKnotportdMigrationCatalogByReference!(args.reference)
  await flushMigrationState(args.store, args.signal)
  // Either answer is flushed first, so a source that cannot re-send the manifest may act on it.
  return result.state === 'absent'
    ? { ...result, durableAbsent: true }
    : { ...result, durableCommitted: true }
}

export function getKnotportdMigrationCatalogState(args: {
  store: Partial<
    Pick<Store, 'getKnotportdMigrationCatalogState' | 'installKnotportdMigrationReceivedBlobs'>
  >
  manifest: KnotportdMigrationManifest
  worktreeHasLiveShells?: WorktreeHasLiveShells
}): KnotportdMigrationCatalogState {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.getKnotportdMigrationCatalogState!(args.manifest)
  if (result.state === 'committed') {
    installReceivedBlobs(args.store, args.manifest, args.worktreeHasLiveShells)
  }
  return result
}

function flushMigrationState(
  store: KnotportdMigrationCatalogFlushStore,
  signal?: AbortSignal
): Promise<void> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  return store.flushPendingOrThrowAsync!({
    signal,
    drainToStableGeneration: false
  })
}
