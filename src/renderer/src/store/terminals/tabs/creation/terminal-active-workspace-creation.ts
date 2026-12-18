import { workspaceToolPlacement } from '@/lib/links/placement/workspace-tool-placement'
import type { TabSplitTarget } from '../../../slices/tabs/tabs-slice-contract'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../../shared/workspace/identity/floating-workspace-id'
import { parseWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import { focusTerminalTabSurface } from '@/components/terminal-pane/input/focus/focus-terminal-tab-surface'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { resolveWorktreeOperationRouteResult } from '@/lib/workspace/ownership/worktree-operation-route'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { KNOTPORT_LAYOUT_OWNER_IS_MAIN } from '../../../../../../shared/workspace-layout/layout-owner-switch'
import { workspaceEditorFiles } from '../../../slices/editor/tabs/workspace-editor-files'
import type { TerminalSlice, TerminalStoreGet, TerminalStoreSet } from '../../terminal-state'

export function createActiveWorkspaceTerminalActions(
  _set: TerminalStoreSet,
  get: TerminalStoreGet
): Pick<TerminalSlice, 'openNewTerminalTabInActiveWorkspace'> {
  return {
    openNewTerminalTabInActiveWorkspace: async (groupId) => {
      const worktreeId = get().activeWorktreeId
      if (worktreeId) {
        await openNewTerminalTabInWorkspace(get, worktreeId, groupId)
      }
    }
  }
}

export async function openNewTerminalTabInWorkspace(
  get: TerminalStoreGet,
  worktreeId: string,
  requestedGroupId?: string,
  requestedSplit?: TabSplitTarget
): Promise<void> {
  const state = get()
  const { targetGroupId: groupId, split } = workspaceToolPlacement(
    state,
    worktreeId,
    requestedGroupId,
    requestedSplit
  )
  const workspaceScope = parseWorkspaceKey(worktreeId)
  const worktreeRoute =
    worktreeId === FLOATING_TERMINAL_WORKTREE_ID || workspaceScope?.type === 'folder'
      ? null
      : resolveWorktreeOperationRouteResult(state, worktreeId)
  if (worktreeRoute && worktreeRoute.kind !== 'resolved') {
    return
  }
  const runtimeEnvironmentId =
    worktreeId === FLOATING_TERMINAL_WORKTREE_ID
      ? null
      : worktreeRoute
        ? worktreeRoute.route.runtimeEnvironmentId
        : runtimeEnvironmentIdOrLocalUnlessTwin(state, worktreeId)
  if (runtimeEnvironmentId) {
    const { createWebRuntimeSessionTerminal } =
      await import('@/runtime/hosted-terminals/creation/web-runtime-terminal-creation')
    const result = await createWebRuntimeSessionTerminal(
      {
        worktreeId,
        environmentId: runtimeEnvironmentId,
        targetGroupId: groupId ?? split?.sourceGroupId,
        activate: true,
        selectWorktree: !split
      },
      { userAct: true }
    )
    if (split && result.status === 'created' && result.mirroredTabId) {
      const { placeMaterializedTab } =
        await import('@/runtime/workspace-layout/commands/tab-group-layout-owner-commands')
      placeMaterializedTab(worktreeId, result.mirroredTabId, split)
    }
    return
  }
  if (isWebClientLocation() && worktreeId !== FLOATING_TERMINAL_WORKTREE_ID) {
    return
  }
  const terminal = get().createTab(worktreeId, groupId, undefined, split ? { split } : undefined)
  // Switch point: main-first split creation selects and focuses once main's frame draws the tab.
  if (
    KNOTPORT_LAYOUT_OWNER_IS_MAIN &&
    split &&
    !(get().tabsByWorktree[worktreeId] ?? []).some((tab) => tab.id === terminal.id)
  ) {
    return
  }
  get().setActiveTab(terminal.id)
  get().setActiveTabType('terminal', worktreeId)
  const latest = get()
  const currentTerminals = latest.tabsByWorktree[worktreeId] ?? []
  const currentEditors = workspaceEditorFiles(
    latest.openFiles,
    latest.unifiedTabsByWorktree[worktreeId]
  )
  const currentBrowsers = latest.browserTabsByWorktree[worktreeId] ?? []
  const stored = latest.tabBarOrderByWorktree[worktreeId]
  const validIds = new Set([
    ...currentTerminals.map((tab) => tab.id),
    ...currentEditors.map((tab) => tab.id),
    ...currentBrowsers.map((tab) => tab.id)
  ])
  const base = (stored ?? []).filter((id) => validIds.has(id))
  const inBase = new Set(base)
  for (const id of validIds) {
    if (!inBase.has(id)) {
      base.push(id)
    }
  }
  // Why: Cmd+J shares the titlebar-button creation path, so append the new terminal after mixed editor/browser tabs, not first.
  get().setTabBarOrder(worktreeId, [...base.filter((id) => id !== terminal.id), terminal.id])
  focusTerminalTabSurface(terminal.id)
}
