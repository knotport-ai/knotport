import { useMemo } from 'react'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { WorktreeStatus } from '../../../../../shared/worktree/row-display/worktree-status-rollup'
import {
  TASK_BOARD_COLUMN_IDS,
  deriveTaskBoardColumn,
  type TaskBoardAgentState,
  type TaskBoardColumnId
} from '../../../../../shared/work-items/task-board-status'
import { useWorktreeActivityStatuses } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-statuses'
import { buildTaskBoardAttachmentIndex, type TaskBoardItem } from './task-board-items'
import type { TaskBoardLinkedPr } from './task-board-fold'
import { isBotItemLive } from '../../../../../shared/bots/bot-items'
import {
  botItemWaitsOnPr,
  deriveKnotportItemColumn,
  deriveKnotportWorkerColumn
} from '../../../../../shared/work-items/task-board-knotport'
import type { TaskBoardTab } from './task-board-preferences'

export type TaskBoardCard = {
  item: TaskBoardItem
  column: TaskBoardColumnId
  workspace: Worktree | null
  agent: TaskBoardAgentState | null
  viewerReviewRequested: boolean
  /** A bot item's PR, with the checks of the PR row folded into this card. */
  linkedPr: TaskBoardLinkedPr | null
}

export type TaskBoardColumns = Record<TaskBoardColumnId, TaskBoardCard[]>

export function taskBoardAgentState(status: WorktreeStatus | undefined): TaskBoardAgentState {
  switch (status) {
    case 'permission':
      return 'waiting'
    case 'working':
    case 'monitoring':
      return 'working'
    case 'failed':
      return 'failed'
    case undefined:
    case 'active':
    case 'done':
    case 'inactive':
    case 'interrupted':
    case 'unconfirmed':
      return 'idle'
  }
}

/** A Knotport row's column and agent: a bot item's own status, or a standalone worker's dispatch and agent. */
function knotportPlacement(
  item: TaskBoardItem,
  now: number
): { column: TaskBoardColumnId | null; agent: TaskBoardAgentState | null } | null {
  const { source } = item
  if (source.provider !== 'knotport') {
    return null
  }
  if (source.kind === 'item') {
    const botItem = source.item
    return {
      column: deriveKnotportItemColumn(
        {
          status: botItem.status,
          closedAt: botItem.closedAt,
          updatedAt: botItem.updatedAt,
          waitsOnPr: botItemWaitsOnPr(botItem)
        },
        now
      ),
      agent: isBotItemLive(botItem) ? 'working' : null
    }
  }
  const { worker } = source
  const column = deriveKnotportWorkerColumn(worker, now)
  return {
    column,
    agent:
      column === 'needs-you'
        ? 'waiting'
        : worker.agentState === 'working' && column === 'in-progress'
          ? 'working'
          : null
  }
}

export function matchesTaskSearch(item: TaskBoardItem, needle: string): boolean {
  if (!needle) {
    return true
  }
  return (
    item.title.toLowerCase().includes(needle) ||
    item.ref.toLowerCase().includes(needle) ||
    item.labels.some((label) => label.toLowerCase().includes(needle))
  )
}

export function useTaskBoardColumns(args: {
  items: readonly TaskBoardItem[]
  workspaces: readonly Worktree[]
  viewerLogin: string | null
  reviewRequestedKeys: ReadonlySet<string>
  tab: TaskBoardTab
  search: string
  hidden: readonly string[]
  now: number
  linkedPrs: ReadonlyMap<string, TaskBoardLinkedPr>
}): { columns: TaskBoardColumns; total: number } {
  const {
    items,
    workspaces,
    viewerLogin,
    reviewRequestedKeys,
    tab,
    search,
    hidden,
    now,
    linkedPrs
  } = args
  const attachmentIndex = useMemo(() => buildTaskBoardAttachmentIndex(workspaces), [workspaces])
  const linked = useMemo(
    () => items.map((item) => [item, attachmentIndex.find(item)] as const),
    [items, attachmentIndex]
  )
  const worktreeIdsKey = [...new Set(linked.flatMap(([, w]) => (w ? [w.id] : [])))].join('\n')
  const worktreeIds = useMemo(
    () => (worktreeIdsKey ? worktreeIdsKey.split('\n') : []),
    [worktreeIdsKey]
  )
  const statuses = useWorktreeActivityStatuses(worktreeIds)
  const hiddenSet = useMemo(() => new Set(hidden), [hidden])
  return useMemo(() => {
    const columns = Object.fromEntries(
      TASK_BOARD_COLUMN_IDS.map((id) => [id, [] as TaskBoardCard[]])
    ) as TaskBoardColumns
    const needle = search.trim().toLowerCase()
    let total = 0
    for (const [item, workspace] of linked) {
      if (hiddenSet.has(item.key) || !matchesTaskSearch(item, needle)) {
        continue
      }
      const knotport = knotportPlacement(item, now)
      if (tab === 'agents' && !workspace && !knotport?.agent) {
        continue
      }
      if (knotport) {
        if (knotport.column) {
          columns[knotport.column].push({
            item,
            column: knotport.column,
            workspace: null,
            agent: knotport.agent,
            viewerReviewRequested: false,
            linkedPr: linkedPrs.get(item.key) ?? null
          })
          total += 1
        }
        continue
      }
      const agent = workspace ? taskBoardAgentState(statuses.get(workspace.id)) : null
      const viewerReviewRequested =
        reviewRequestedKeys.has(item.key) ||
        (viewerLogin !== null &&
          item.reviewRequestedLogins.some(
            (login) => login.toLowerCase() === viewerLogin.toLowerCase()
          ))
      const column = deriveTaskBoardColumn(
        {
          kind: item.kind,
          state: item.state,
          providerStateType: item.providerStateType,
          updatedAt: item.updatedAt,
          viewerReviewRequested,
          workspaceAgent: agent
        },
        now
      )
      if (!column) {
        continue
      }
      columns[column].push({
        item,
        column,
        workspace,
        agent,
        viewerReviewRequested,
        linkedPr: null
      })
      total += 1
    }
    return { columns, total }
  }, [linked, hiddenSet, search, tab, statuses, reviewRequestedKeys, viewerLogin, now, linkedPrs])
}
