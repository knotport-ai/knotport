import type { AppState } from '@/store/types'
import type { GitBranchCompareSummary } from '../../../../../shared/git/diff/git-diff-compare-types'

export type WorktreeGitChangesSummary = {
  changedFileCount: number
  additions: number
  deletions: number
  hasUncommittedChanges: boolean
  hasBranchChanges: boolean
  hasDiff: boolean
}

export function hasReadyBranchCompare(
  summary: GitBranchCompareSummary | null | undefined
): summary is GitBranchCompareSummary {
  return Boolean(
    summary?.status === 'ready' && summary.baseOid && summary.headOid && summary.mergeBase
  )
}

export function formatShortBranchName(branch: string | null | undefined): string | null {
  const trimmed = branch?.trim() ?? ''
  if (!trimmed) {
    return null
  }
  return trimmed.startsWith('refs/heads/') ? trimmed.slice('refs/heads/'.length) : trimmed
}

const EMPTY_GIT_CHANGES: WorktreeGitChangesSummary = {
  changedFileCount: 0,
  additions: 0,
  deletions: 0,
  hasUncommittedChanges: false,
  hasBranchChanges: false,
  hasDiff: false
}

export function summarizeWorktreeGitChanges(
  state: Pick<
    AppState,
    | 'gitStatusByWorktree'
    | 'gitBranchCompareSummaryByWorktree'
    | 'gitBranchChangesByWorktree'
    | 'gitBranchLineTotalByWorktree'
  >,
  worktreeId: string
): WorktreeGitChangesSummary {
  const uncommitted = state.gitStatusByWorktree[worktreeId] ?? []
  const branchSummary = state.gitBranchCompareSummaryByWorktree[worktreeId]
  const readyBranch = hasReadyBranchCompare(branchSummary) ? branchSummary : null
  const branchChanges = readyBranch ? (state.gitBranchChangesByWorktree[worktreeId] ?? []) : []

  if (uncommitted.length > 0) {
    const uniquePaths = new Set<string>()
    let additions = 0
    let deletions = 0
    for (const entry of uncommitted) {
      uniquePaths.add(entry.path)
      additions += entry.added ?? 0
      deletions += entry.removed ?? 0
    }
    return {
      changedFileCount: uniquePaths.size,
      additions,
      deletions,
      hasUncommittedChanges: true,
      hasBranchChanges: branchChanges.length > 0,
      hasDiff: true
    }
  }

  if (readyBranch && branchChanges.length > 0) {
    const lineTotal = state.gitBranchLineTotalByWorktree[worktreeId]
    const matchesBase = lineTotal && lineTotal.mergeBase === readyBranch.mergeBase
    const additions = matchesBase
      ? lineTotal.added
      : branchChanges.reduce((sum, entry) => sum + (entry.added ?? 0), 0)
    const deletions = matchesBase
      ? lineTotal.removed
      : branchChanges.reduce((sum, entry) => sum + (entry.removed ?? 0), 0)
    return {
      changedFileCount: branchChanges.length,
      additions,
      deletions,
      hasUncommittedChanges: false,
      hasBranchChanges: true,
      hasDiff: true
    }
  }

  return EMPTY_GIT_CHANGES
}
