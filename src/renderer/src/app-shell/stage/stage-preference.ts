import type { AppState } from '@/store/types'
import { create } from 'zustand'
import type { StagePreference } from './spatial-budget'

// Each renderer owns its own presentation. Layout snapshots still describe only tabs and groups.
type Preferences = ReadonlyMap<string, { groupId: string | undefined; preference: StagePreference }>
export const useStagePreferences = create<Preferences>(() => new Map())

export function setStagePreference(
  worktreeId: string,
  groupId: string | undefined,
  preference: StagePreference
): void {
  useStagePreferences.setState((old) => new Map(old).set(worktreeId, { groupId, preference }), true)
}

export function releaseStagePreference(worktreeId: string): void {
  useStagePreferences.setState((old) => {
    if (!old.has(worktreeId)) {
      return old
    }
    const next = new Map(old)
    next.delete(worktreeId)
    return next
  }, true)
}

/** A deliberate right split differs from a quick link. Apply it only after a tab exists. */
export function preferOpenedBrowserDock(
  state: Pick<
    AppState,
    'activeWorktreeId' | 'layoutByWorktree' | 'groupsByWorktree' | 'unifiedTabsByWorktree'
  >,
  sourceGroupId: string
): void {
  const id = state.activeWorktreeId
  if (!id) {
    return
  }
  const tree = state.layoutByWorktree[id]
  if (tree?.type !== 'split' || tree.direction !== 'horizontal' || tree.second.type !== 'leaf') {
    return
  }
  const groupId = tree.second.groupId
  const groups = state.groupsByWorktree[id] ?? []
  const active = groups.find((g) => g.id === groupId)?.activeTabId
  if (
    groups.some((group) => group.id === sourceGroupId) &&
    state.unifiedTabsByWorktree[id]?.some(
      (tab) => tab.id === active && tab.contentType === 'browser'
    )
  ) {
    setStagePreference(id, groupId, 'dock')
  }
}
