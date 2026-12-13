import type { KnotportdMigrationCatalogState } from '../../../../shared/knotportd-migration/knotportd-migration-manifest'

export async function resolveDurableKnotportdCatalogMutation(
  mutate: () => Promise<KnotportdMigrationCatalogState>,
  read: () => Promise<KnotportdMigrationCatalogState>,
  accepted: (state: KnotportdMigrationCatalogState) => boolean
) {
  try {
    return await mutate()
  } catch (mutationError) {
    let observed: KnotportdMigrationCatalogState
    try {
      observed = await read()
    } catch {
      throw mutationError
    }
    if (!accepted(observed)) {
      throw mutationError
    }
  }
  // State reads may reflect unflushed mutations; an idempotent acknowledgment proves durability.
  return mutate()
}
