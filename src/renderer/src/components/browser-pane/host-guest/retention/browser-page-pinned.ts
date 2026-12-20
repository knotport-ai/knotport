import { useAppStore } from '../../../../store/index'
import type { AppState } from '../../../../store/types'

export type BrowserPinnedLookupState = Pick<
  AppState,
  'browserPagesByWorkspace' | 'unifiedTabsByWorktree'
>

/** Resolves whether the owning unified browser tab for a page is pinned in any worktree. */
export function isBrowserPagePinned(
  pageId: string,
  state: Partial<BrowserPinnedLookupState> = useAppStore.getState()
): boolean {
  const pagesByWorkspace = state.browserPagesByWorkspace
  const unifiedTabsByWorktree = state.unifiedTabsByWorktree
  if (!pagesByWorkspace || !unifiedTabsByWorktree) {
    return false
  }
  const owningWorkspaceIds = new Set<string>()
  for (const [workspaceId, pages] of Object.entries(pagesByWorkspace)) {
    if (pages?.some((page) => page.id === pageId)) {
      owningWorkspaceIds.add(workspaceId)
    }
  }
  if (owningWorkspaceIds.size === 0) {
    return false
  }
  for (const tabs of Object.values(unifiedTabsByWorktree)) {
    if (
      tabs?.some(
        (tab) =>
          tab.contentType === 'browser' &&
          tab.isPinned === true &&
          owningWorkspaceIds.has(tab.entityId)
      )
    ) {
      return true
    }
  }
  return false
}
