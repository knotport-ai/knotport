import type { Repo } from '../../../../../shared/repository/repo-types'
import type { TaskSourceContext } from '../../../../../shared/work-items/task-source-context'
import type { TaskProvider } from '../../../../../shared/work-items/task-providers'
import type { LinearIssueAttributeFilter } from '../../../../../shared/linear/issue-attribute-filter'
import { TASK_BOARD_DONE_WINDOW_MS } from '../../../../../shared/work-items/task-board-status'
import type { TaskBoardSourceLoad } from '../../../../../shared/work-items/task-board-load'
import type { TaskBoardTab } from './task-board-preferences'

export type TaskBoardFeedInput = {
  active: boolean
  providers: readonly TaskProvider[]
  tab: TaskBoardTab
  repos: readonly Repo[]
  selectedRepos: readonly Repo[]
  selectedReposKey: string
  unreachableTaskSourceHostIds: ReadonlySet<TaskSourceContext['hostId']>
  linearConnected: boolean
  linearTaskSourceContext: TaskSourceContext | null
  selectedLinearWorkspaceId: string | null
  linearAttributeFilter: LinearIssueAttributeFilter | null
  invalidationNonce: number
}

/** Done reads ask the provider for work closed since the window start; cards still filter by update time. */
export function taskBoardDoneSince(now: number): string {
  return new Date(now - TASK_BOARD_DONE_WINDOW_MS).toISOString().slice(0, 10)
}

export function dedupeTaskBoardRows<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const seen = new Map<string, T>()
  for (const item of items) {
    seen.set(keyOf(item), item)
  }
  return [...seen.values()]
}

export type TaskBoardProviderFeed<T> = {
  items: readonly T[]
  load: TaskBoardSourceLoad
  error: string | null
  /** Board keys of rows the provider says request the viewer's review. */
  reviewRequestedKeys?: readonly string[]
}
