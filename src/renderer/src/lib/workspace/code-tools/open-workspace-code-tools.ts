import { readBots } from '@/lib/bot-catalog'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { getAttachedWorktreesForFolderWorkspace } from '@/components/right-sidebar/folder-workspaces/folder-workspace-attached-worktrees'
import { useAppStore } from '@/store'
import { findWorktreeById } from '@/store/github/refresh/worktree-refresh'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { selectSidebarChildrenByParentIdentity } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import { openNewTerminalTabInWorkspace } from '@/store/terminals/tabs/creation/terminal-active-workspace-creation'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { AppState } from '@/store/types'
import { resolveBotLinkedRepos } from '../../../../../shared/bots/bot-linked-repos'
import { resolveWorkspaceAgent } from '../../../../../shared/bots/workspace-agent-resolution'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../shared/bots/bot-group'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  parseWorkspaceKey
} from '../../../../../shared/workspace/identity/workspace-scope'
import { isWorktreeRetiredByRemoval } from '../../../../../shared/worktree/removal/removal-visibility'
import type { Worktree } from '../../../../../shared/worktree/types'
import {
  formatShortBranchName,
  hasReadyBranchCompare,
  summarizeWorktreeGitChanges,
  type WorktreeGitChangesSummary
} from './worktree-git-changes-summary'

export { formatShortBranchName, summarizeWorktreeGitChanges, type WorktreeGitChangesSummary }

export type WorkspaceCodeTarget = {
  key: string
  worktreeId: string
  worktreePath: string
  label: string
  branchLabel: string | null
  repo: Repo | null
  executionHostId: ExecutionHostId
  source: 'checkout' | 'worker' | 'linked-repo'
  changes: WorktreeGitChangesSummary
}

export function pickPrimaryWorktreeForRepo(state: AppState, repoId: string): Worktree | null {
  const candidates = (selectWorktreesByRepo(state)[repoId] ?? []).filter(
    (worktree) => !worktree.isArchived && !worktree.isBare && !isWorktreeRetiredByRemoval(worktree)
  )
  if (candidates.length === 0) {
    return null
  }
  const active = candidates.find((worktree) => worktree.id === state.activeWorktreeId)
  if (active) {
    return active
  }
  return (
    [...candidates].sort(
      (left, right) =>
        (right.lastActivityAt ?? 0) - (left.lastActivityAt ?? 0) ||
        Number(right.isMainWorktree) - Number(left.isMainWorktree) ||
        (left.sortOrder ?? 0) - (right.sortOrder ?? 0)
    )[0] ?? null
  )
}

export function openWorktreeCombinedDiff({
  targetWorktreeId,
  targetWorktreePath,
  placementWorkspaceId,
  targetGroupId,
  splitRight = false
}: {
  targetWorktreeId: string
  targetWorktreePath: string
  placementWorkspaceId?: string | null
  targetGroupId?: string | null
  splitRight?: boolean
}): 'opened-diff' | 'opened-source-control' {
  const state = useAppStore.getState()
  const hostWorkspaceId = placementWorkspaceId ?? state.activeWorktreeId ?? targetWorktreeId
  const baseGroupId =
    targetGroupId ??
    state.activeGroupIdByWorktree[hostWorkspaceId] ??
    state.groupsByWorktree[hostWorkspaceId]?.[0]?.id ??
    undefined

  const uncommitted = state.gitStatusByWorktree[targetWorktreeId] ?? []
  const branchSummary = state.gitBranchCompareSummaryByWorktree[targetWorktreeId]
  const readyBranch = hasReadyBranchCompare(branchSummary) ? branchSummary : null
  const branchChanges = readyBranch
    ? (state.gitBranchChangesByWorktree[targetWorktreeId] ?? [])
    : []

  if (uncommitted.length === 0 && (!readyBranch || branchChanges.length === 0)) {
    state.setRightSidebarTab('source-control')
    state.setRightSidebarOpen(true)
    return 'opened-source-control'
  }

  let resolvedGroupId = baseGroupId
  if (splitRight && baseGroupId) {
    const splitGroupId = state.createEmptySplitGroup(hostWorkspaceId, baseGroupId, 'right')
    if (splitGroupId) {
      resolvedGroupId = splitGroupId
    }
  }

  const options = {
    placementWorkspaceId: hostWorkspaceId,
    ...(resolvedGroupId ? { targetGroupId: resolvedGroupId } : {})
  }
  if (uncommitted.length > 0) {
    state.openAllDiffs(
      targetWorktreeId,
      targetWorktreePath,
      undefined,
      undefined,
      undefined,
      options
    )
  } else if (readyBranch) {
    state.openBranchAllDiffs(targetWorktreeId, targetWorktreePath, readyBranch, undefined, options)
  }
  return 'opened-diff'
}

export function toggleWorkspaceFileExplorer(targetWorktreeId?: string | null): void {
  const state = useAppStore.getState()
  if (targetWorktreeId && targetWorktreeId !== state.activeWorktreeId) {
    const worktree = findWorktreeById(state, targetWorktreeId)
    activateAndRevealWorkspace(targetWorktreeId, {
      navigationIntent: 'user-open',
      ...(worktree?.hostId ? { executionHostId: worktree.hostId } : {})
    })
    const next = useAppStore.getState()
    next.setRightSidebarTab('explorer')
    next.setRightSidebarOpen(true)
    return
  }
  const nextOpen = !(state.rightSidebarOpen && state.rightSidebarTab === 'explorer')
  state.setRightSidebarTab('explorer')
  state.setRightSidebarOpen(nextOpen)
}

export function openWorkspaceTerminalTab(targetWorkspaceId: string, groupId?: string | null): void {
  const state = useAppStore.getState()
  if (targetWorkspaceId !== state.activeWorktreeId) {
    const worktree = findWorktreeById(state, targetWorkspaceId)
    activateAndRevealWorkspace(targetWorkspaceId, {
      navigationIntent: 'user-open',
      ...(worktree?.hostId ? { executionHostId: worktree.hostId } : {})
    })
    void openNewTerminalTabInWorkspace(useAppStore.getState, targetWorkspaceId)
    return
  }
  void openNewTerminalTabInWorkspace(useAppStore.getState, targetWorkspaceId, groupId ?? undefined)
}

export function resolveConversationCodeTargetsFromState({
  state,
  worktreeId,
  bot,
  botGroup,
  extraWorkerWorktreeIds = []
}: {
  state: AppState
  worktreeId: string | null
  bot?: Bot | null
  botGroup?: BotGroup | null
  extraWorkerWorktreeIds?: readonly string[]
}): WorkspaceCodeTarget[] {
  if (!worktreeId) {
    return []
  }
  const repoById = new Map(state.repos.map((repo) => [repo.id, repo]))
  const targets = new Map<string, WorkspaceCodeTarget>()

  const addWorktree = (
    worktree: Worktree,
    source: WorkspaceCodeTarget['source'],
    fallbackRepo?: Repo | null
  ): void => {
    if (targets.has(worktree.id) || isWorktreeRetiredByRemoval(worktree)) {
      return
    }
    const repo = repoById.get(worktree.repoId) ?? fallbackRepo ?? null
    const executionHostId = worktree.hostId ?? (repo ? getRepoExecutionHostId(repo) : 'local')
    targets.set(worktree.id, {
      key: worktree.id,
      worktreeId: worktree.id,
      worktreePath: worktree.path,
      label: repo?.displayName ?? worktree.displayName,
      branchLabel: formatShortBranchName(worktree.branch) ?? worktree.displayName,
      repo,
      executionHostId,
      source,
      changes: summarizeWorktreeGitChanges(state, worktree.id)
    })
  }

  const scope = parseWorkspaceKey(worktreeId)
  if (scope?.type !== 'folder') {
    const checkout = findWorktreeById(state, worktreeId)
    if (checkout) {
      addWorktree(checkout, 'checkout')
    }
    return [...targets.values()]
  }

  for (const workerWorktreeId of extraWorkerWorktreeIds) {
    const workerWorktree = findWorktreeById(state, workerWorktreeId)
    if (workerWorktree) {
      addWorktree(workerWorktree, 'worker')
    }
  }

  const statuses = readRuntimeStatuses()
  const attached = getAttachedWorktreesForFolderWorkspace({
    executionHostId: bot?.hostId ?? botGroup?.hostId ?? state.activeWorkspaceExecutionHostId,
    activeWorkspaceKey: worktreeId,
    activeWorktreeId: worktreeId,
    folderWorkspaces: selectFolderWorkspaces(state),
    childrenByParentIdentity: selectSidebarChildrenByParentIdentity(state, statuses),
    workspaceLineageByChildKey: state.workspaceLineageByChildKey,
    worktreeLineageById: state.worktreeLineageById
  })
  for (const owner of attached.owners) {
    addWorktree(owner.worktree, 'worker')
  }

  const resolvedBot = bot ?? resolveWorkspaceAgent(readBots(), worktreeId)?.agent ?? null
  const resolvedGroup =
    botGroup ??
    readBotGroups().find((entry) => folderWorkspaceKey(entry.folderWorkspaceId) === worktreeId) ??
    null

  const linked = resolveBotLinkedRepos({
    bot: resolvedBot,
    group: resolvedGroup,
    projects: state.projects,
    repos: state.repos
  })
  for (const entry of linked.entries) {
    const primary = pickPrimaryWorktreeForRepo(state, entry.repo.id)
    if (primary) {
      addWorktree(primary, 'linked-repo', entry.repo)
    }
  }

  return [...targets.values()].sort(
    (left, right) =>
      Number(right.changes.hasDiff) - Number(left.changes.hasDiff) ||
      right.changes.changedFileCount - left.changes.changedFileCount
  )
}
