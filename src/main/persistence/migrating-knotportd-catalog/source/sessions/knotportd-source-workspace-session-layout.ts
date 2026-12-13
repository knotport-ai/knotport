import type { WorkspaceSessionState } from '../../../../../shared/workspace-session/workspace-session-state-types'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import {
  knotportdMigrationOwnerMatchesScope,
  type KnotportdMigrationSourceScope
} from '../catalog/knotportd-source-scope'

export function collectOwnedTerminalTabIds(
  session: WorkspaceSessionState,
  scope: KnotportdMigrationSourceScope
): Set<string> {
  const tabIds = new Set(
    Object.entries(session.tabsByWorktree ?? {}).flatMap(([ownerKey, tabs]) =>
      knotportdMigrationOwnerMatchesScope(ownerKey, scope) ? tabs.map((tab) => tab.id) : []
    )
  )
  for (const [ownerKey, tabs] of Object.entries(session.unifiedTabs ?? {})) {
    if (!knotportdMigrationOwnerMatchesScope(ownerKey, scope)) {
      continue
    }
    for (const tab of tabs) {
      if (tab.contentType === 'terminal') {
        tabIds.add(tab.id)
        tabIds.add(tab.entityId)
      }
    }
  }
  return tabIds
}
/** The terminal gate proves exit; move layouts without relay handles so destination shells start fresh. */
export function dropKnotportdMigrationTerminalBindings(fragment: WorkspaceSessionState): void {
  for (const tabs of Object.values(fragment.tabsByWorktree ?? {})) {
    for (const tab of tabs) {
      tab.ptyId = null
    }
  }
  for (const layout of Object.values(fragment.terminalLayoutsByTabId ?? {})) {
    delete layout.ptyIdsByLeafId
  }
  delete fragment.remoteSessionIdsByTabId
  delete fragment.desktopRelayOwnerByTabId
  delete fragment.desktopRelayAdoptionVersion
  delete fragment.terminalPtyIncarnationsByPaneKey
  delete fragment.activeWorktreeIdsOnShutdown
  // Folder fences guarded relay PTYs; only repo fences migrate.
  for (const key of Object.keys(fragment.terminalTopologyRevisionByRepoId ?? {})) {
    if (parseWorkspaceKey(key)?.type === 'folder') {
      delete fragment.terminalTopologyRevisionByRepoId?.[key]
    }
  }
}
