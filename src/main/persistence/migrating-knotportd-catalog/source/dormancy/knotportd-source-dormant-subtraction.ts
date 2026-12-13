import type { KnotportdMigrationManifest } from '../../../../../shared/knotportd-migration/knotportd-migration-manifest'
import type { PersistedState } from '../../../../../shared/knotport-profiles/persisted-state-types'
import { subtractKnotportdSourceWorktreeMetadata } from '../worktrees/knotportd-source-worktree-metadata'
import { subtractKnotportdMigrationSourceAutomationState } from '../automations/knotportd-source-automation-subtraction'
import { subtractKnotportdMigrationSourceWorkspaceSession } from '../sessions/knotportd-source-workspace-session-subtraction'
import { subtractKnotportdMigrationClientState } from '../clients/knotportd-source-client-subtraction'

/** Mutate a delta-view copy only. */
export function subtractKnotportdMigrationSourceDormantState(
  state: PersistedState,
  manifest: KnotportdMigrationManifest
): void {
  // Include state a downgraded build added even when the manifest had none.
  subtractKnotportdSourceWorktreeMetadata(state, manifest)
  subtractKnotportdMigrationSourceAutomationState(state, manifest)
  const dormant = manifest.payload.dormantState
  if (!dormant) {
    return
  }
  dormant.worktreeLineage.forEach((entry) => delete state.worktreeLineageById[entry.sourceKey])
  dormant.workspaceLineage.forEach(
    (entry) => delete state.workspaceLineageByChildKey[entry.sourceKey]
  )
  for (const preset of dormant.sparsePresets) {
    const remaining = (state.sparsePresetsByRepo[preset.repoId] ?? []).filter(
      (entry) => entry.id !== preset.id
    )
    if (remaining.length > 0) {
      state.sparsePresetsByRepo[preset.repoId] = remaining
    } else {
      delete state.sparsePresetsByRepo[preset.repoId]
    }
  }
  for (const entry of dormant.retiredWorktreeNames) {
    delete state.retiredWorktreeNamesByRepo?.[entry.repoId]
  }
  subtractKnotportdMigrationSourceWorkspaceSession(state, manifest)
  subtractKnotportdMigrationClientState(state, manifest)
  // Retain snapshot files: the prior durable profile and rollback evidence can still reference them.
}
