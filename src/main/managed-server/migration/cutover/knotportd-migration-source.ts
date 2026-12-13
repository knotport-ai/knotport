/** Expose fenced-source checks/release through the cutover port; conversion owns terminal assessment, export and fence acquisition. */
import type { KnotportdMigrationSourceKind } from '../../../../shared/knotportd-migration/knotportd-migration-source-kind'
import type {
  KnotportdMigrationCatalogPayload,
  KnotportdMigrationManifest
} from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import type { KnotportdMigrationSourceCutover } from '../../../../shared/knotportd-migration/knotportd-migration-source-cutover'
import type {
  KnotportdMigrationExportedBlob,
  KnotportdMigrationManifestExportOptions
} from '../../../persistence/migrating-knotportd-catalog/source/catalog/knotportd-migration-manifest-export'
import type {
  KnotportdMigrationFenceResult,
  KnotportdMigrationFenceState
} from '../../../ssh/migration-source/knotportd-migration-source-fence'
import type { KnotportdMigrationTerminalVerdict } from '../../../ssh/migration-source/knotportd-migration-terminal-gate'

export type KnotportdMigrationSourceCutoverPort = {
  /** Before every stage and commit; throws unless the fenced source still matches the journal.
   * Returns the bytes of the blobs its manifest names, which that match proves are the journaled ones. */
  verifyFence: (cutover: KnotportdMigrationSourceCutover) => KnotportdMigrationExportedBlob[]
  /** Drops the fence, then the journal; only on proof the destination holds nothing. */
  releaseFence: (cutover: KnotportdMigrationSourceCutover) => Promise<void>
}

type KnotportdMigrationFenceAcquireArgs = {
  destinationEnvironmentId: string
  destinationName: string
  terminalProof: KnotportdMigrationTerminalVerdict
  now?: () => Date
  signal?: AbortSignal
}

export type KnotportdMigrationSource = KnotportdMigrationSourceCutoverPort & {
  readonly kind: KnotportdMigrationSourceKind
  readonly journalKey: string
  collectCatalog: () => KnotportdMigrationCatalogPayload
  /** Rewrite paths before signing; export must not mutate source. */
  exportManifest: (options?: KnotportdMigrationManifestExportOptions) => KnotportdMigrationManifest
  /** Before the fence. Loss of contact is `unverifiable`, never `exited`. */
  assessTerminals: () => Promise<KnotportdMigrationTerminalVerdict>
  retireProvenExitedTerminals: (proof: KnotportdMigrationTerminalVerdict) => void
  /** Throws when the journal cannot be read: an unreadable record keeps the source fenced. */
  resolveFence: () => KnotportdMigrationFenceState
  /** Journal, then fence, then flush, then the terminal re-check under the fence. */
  acquireFence: (args: KnotportdMigrationFenceAcquireArgs) => Promise<KnotportdMigrationFenceResult>
}
