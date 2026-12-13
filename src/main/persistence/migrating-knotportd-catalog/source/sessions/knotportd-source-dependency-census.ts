import type { KnotportdMigrationManifest } from '../../../../../shared/knotportd-migration/knotportd-migration-manifest'
import {
  KNOTPORTD_MIGRATION_DEPENDENCY_KINDS,
  type KnotportdMigrationDependencyKind
} from '../../../../../shared/knotportd-migration/knotportd-migration-preflight'
import type { PersistedState } from '../../../../../shared/knotport-profiles/persisted-state-types'
import type { TerminalScrollbackSnapshotStorage } from '../../../../pty/scrollback/terminal-scrollback-snapshots'
import {
  inspectKnotportdMigrationSourceSessions,
  type KnotportdMigrationSourceSessionInspection
} from './knotportd-source-session-dependencies'
import {
  collectKnotportdMigrationSourceDormantState,
  knotportdMigrationLeavesBehind
} from '../dormancy/knotportd-source-dormant-state'
import {
  createKnotportdMigrationSourceScope,
  knotportdMigrationOwnerMatchesScope,
  knotportdMigrationPartitionScope,
  type KnotportdMigrationSourceScope
} from '../catalog/knotportd-source-scope'
import { paneBelongsToTabs } from '../../../../../shared/workspace-session/workspace-session-pane-ownership'

export type KnotportdMigrationSourceDependencyCensus = {
  totalCount: number
  counts: Record<KnotportdMigrationDependencyKind, number>
  /** Blocker names and remedies where available. */
  names?: Partial<Record<KnotportdMigrationDependencyKind, string[]>>
}

export function collectKnotportdMigrationUntransferredDependencyCensus(
  state: PersistedState,
  manifest: KnotportdMigrationManifest,
  storage?: TerminalScrollbackSnapshotStorage
): KnotportdMigrationSourceDependencyCensus {
  const scope = createKnotportdMigrationSourceScope({
    source: manifest.source,
    catalog: manifest.payload,
    repos: state.repos
  })
  const sessions = inspectKnotportdMigrationSourceSessions(state, {
    hostId: scope.hostId,
    ownerMatches: (ownerKey, partitionHostId) =>
      knotportdMigrationOwnerMatchesScope(
        ownerKey,
        knotportdMigrationPartitionScope(scope, partitionHostId)
      )
  })
  const dormant = collectKnotportdMigrationSourceDormantState(
    state,
    manifest.source,
    manifest.payload,
    storage,
    manifest.destinationEnvironmentId
  )
  const counts: Record<KnotportdMigrationDependencyKind, number> = {
    ...dormant.blockedCounts,
    'terminal-lease': state.sshRemotePtyLeases.filter(
      (lease) => lease.targetId === scope.targetId && lease.state !== 'terminated'
    ).length,
    // Retained recoveries can stay behind; the terminal gate still requires exit.
    'terminal-recovery': knotportdMigrationLeavesBehind(state, scope.targetId)
      ? 0
      : countTerminalRecoveryState(state, scope, sessions)
  }
  return {
    counts,
    totalCount: KNOTPORTD_MIGRATION_DEPENDENCY_KINDS.reduce(
      (total, kind) => total + counts[kind],
      0
    ),
    names: {
      ...(dormant.blockedSessionItems.length > 0
        ? { 'workspace-session': dormant.blockedSessionItems }
        : {}),
      ...(dormant.runningAutomationItems.length > 0
        ? { 'automation-run': dormant.runningAutomationItems }
        : {})
    }
  }
}

// The terminal gate proves recovery leases exited; hook aliases add no independent terminal ownership.
function countTerminalRecoveryState(
  state: PersistedState,
  scope: KnotportdMigrationSourceScope,
  sessions: KnotportdMigrationSourceSessionInspection
): number {
  return state.migrationUnsupportedPtyEntries.filter(
    (entry) =>
      knotportdMigrationOwnerMatchesScope(entry.worktreeId, scope) ||
      (entry.tabId ? sessions.tabIds.has(entry.tabId) : false) ||
      sessions.ptyIds.has(entry.ptyId) ||
      (entry.paneKey ? paneBelongsToTabs(entry.paneKey, sessions.tabIds) : false)
  ).length
}
