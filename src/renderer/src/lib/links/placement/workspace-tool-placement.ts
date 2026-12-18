import type { AppState } from '@/store/types'
import type { TabSplitTarget } from '@/store/slices/tabs/tabs-slice-contract'
import { isFloatingWorkspaceId } from '../../../../../shared/workspace/identity/floating-workspace-worktree'
import { resolveLinkOpenSidePlacement } from './adjacent-link-open-group'

/** Reuse an auxiliary group before splitting. Opening another tool from a tool keeps its group. */
export function workspaceToolPlacement(
  state: Pick<
    AppState,
    'layoutByWorktree' | 'groupsByWorktree' | 'unifiedTabsByWorktree' | 'activeGroupIdByWorktree'
  >,
  worktreeId: string,
  groupId?: string,
  intent?: TabSplitTarget | TabSplitTarget['splitDirection']
): { targetGroupId?: string; split?: TabSplitTarget } {
  const requested =
    typeof intent === 'string' ? { sourceGroupId: groupId, splitDirection: intent } : intent
  const sourceGroupId =
    requested?.sourceGroupId ?? groupId ?? state.activeGroupIdByWorktree?.[worktreeId]
  const groups = state.groupsByWorktree?.[worktreeId] ?? []
  const source = groups.find((group) => group.id === sourceGroupId)
  const tab = state.unifiedTabsByWorktree?.[worktreeId]?.find(
    (item) => item.id === source?.activeTabId
  )
  if (
    !source ||
    !source.activeTabId ||
    isFloatingWorkspaceId(worktreeId) ||
    (!requested && tab?.contentType !== 'agent-session' && tab?.viewMode !== 'chat')
  ) {
    return { targetGroupId: groupId }
  }
  const layout = state.layoutByWorktree?.[worktreeId]
  if (
    layout?.type === 'split' &&
    layout.direction === 'horizontal' &&
    layout.second.type === 'leaf' &&
    layout.second.groupId === sourceGroupId &&
    requested?.splitDirection === 'right'
  ) {
    return { targetGroupId: sourceGroupId }
  }
  const placement = resolveLinkOpenSidePlacement({
    layout,
    groups,
    sourceGroupId
  })
  if (placement && 'groupId' in placement) {
    return { targetGroupId: placement.groupId }
  }
  return {
    split: {
      sourceGroupId: source.id,
      splitDirection: requested?.splitDirection ?? 'right',
      ...(typeof intent === 'object' && intent.activate === false ? { activate: false } : {})
    }
  }
}
