import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { RailPageBody } from '@/components/rail-page/RailPage'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { getWorkItemRepo } from '@/lib/work-items/work-item-repo-row'
import {
  issueCopiedMessage,
  issueCopyFailedMessage
} from '@/components/clipboard/issue-copy-target-messages'
import type { TaskPageComposerActionsModel } from '../use-task-page-composer-actions'
import { getTaskPageRepoSourceContext } from '../../../lib/work-items/task-repo-source-context'
import { TaskPageProjectsEmptyState } from '../TaskPageProjectsEmptyState'
import { TaskBoardChrome } from './TaskBoardChrome'
import { TaskBoard } from './TaskBoard'
import { TaskBoardDetail } from './TaskBoardDetail'
import type { TaskBoardCardActions } from './TaskBoardCardMenu'
import type { TaskBoardItem } from './task-board-items'
import type { TaskProvider } from '../../../../../shared/work-items/task-providers'
import { setBotItemsStatus } from '@/components/bots/items/bot-item-bulk-writes'
import { foldTaskBoardItems } from './task-board-fold'
import { useTaskBoardKnotport } from './use-task-board-knotport'
import { useTaskBoardFeed } from './use-task-board-feed'
import { useTaskBoardColumns, type TaskBoardCard } from './use-task-board-columns'
import { useTaskBoardPrChecks } from './use-task-board-pr-checks'
import { useAppStore } from '@/store/index'
import { selectRepoCatalogPending } from '../repo-catalog-pending'
import {
  TASK_BOARD_LOAD_SETTLED,
  TASK_BOARD_LOAD_WAITING,
  taskBoardPendingColumns,
  taskBoardRefreshing
} from '../../../../../shared/work-items/task-board-load'
import {
  TASK_BOARD_COLUMN_IDS,
  type TaskBoardColumnId
} from '../../../../../shared/work-items/task-board-status'
import {
  hideTaskBoardItem,
  unhideTaskBoardItem,
  useTaskBoardPreferences
} from './task-board-preferences'

// A source that never answers stops holding skeletons after this long; its errors show instead.
const PENDING_CAP_MS = 15_000

/** Each scope (source, tab, projects) gets its own window, so a switch never inherits an expired wait. */
function useCappedPending(scope: string, pending: boolean): boolean {
  const [expiredScope, setExpiredScope] = useState<string | null>(null)
  useEffect(() => {
    if (!pending) {
      setExpiredScope(null)
      return
    }
    const timer = setTimeout(() => setExpiredScope(scope), PENDING_CAP_MS)
    return () => clearTimeout(timer)
  }, [pending, scope])
  return pending && expiredScope !== scope
}

export function TaskBoardView({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element {
  const t = useTranslate()
  const preferences = useTaskBoardPreferences()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<TaskBoardItem | null>(null)
  const providers = useMemo<TaskProvider[]>(
    () =>
      preferences.source === 'all'
        ? model.visibleSourceOptions.map((option) => option.id)
        : preferences.source === 'knotport'
          ? []
          : [preferences.source],
    [preferences.source, model.visibleSourceOptions]
  )
  const knotport = useTaskBoardKnotport(
    model.taskPageActive && (preferences.source === 'all' || preferences.source === 'knotport')
  )
  const feed = useTaskBoardFeed({
    active: model.taskPageActive,
    providers,
    tab: preferences.tab,
    repos: model.repos,
    selectedRepos: model.selectedRepos,
    selectedReposKey: model.selectedReposKey,
    unreachableTaskSourceHostIds: model.unreachableTaskSourceHostIds,
    linearConnected: model.linearConnected,
    linearTaskSourceContext: model.linearTaskSourceContext,
    selectedLinearWorkspaceId: model.selectedLinearWorkspaceId,
    linearAttributeFilter: model.linearAttributeFilter,
    invalidationNonce: model.workItemsInvalidationNonce
  })
  // Why mount time: the 7-day Done window needs no finer clock than one page visit.
  const [now] = useState(() => Date.now())
  const folded = useMemo(() => {
    const merged = knotport.items.length
      ? [...feed.items, ...knotport.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      : feed.items
    return foldTaskBoardItems(merged)
  }, [feed.items, knotport.items])
  const catalogPending = useAppStore(selectRepoCatalogPending)
  const wantsLinear =
    (preferences.source === 'all' || preferences.source === 'linear') &&
    model.preferredVisibleTaskProviders.includes('linear')
  const loads = [
    ...feed.loads,
    knotport.pending ? TASK_BOARD_LOAD_WAITING : TASK_BOARD_LOAD_SETTLED,
    catalogPending || (wantsLinear && !model.linearStatusReady)
      ? TASK_BOARD_LOAD_WAITING
      : TASK_BOARD_LOAD_SETTLED
  ]
  const pendingKey = [...taskBoardPendingColumns(loads)].join(' ')
  const pending = useCappedPending(
    `${preferences.source}|${preferences.tab}|${model.selectedReposKey}`,
    model.taskPageActive && pendingKey !== ''
  )
  const loadingColumns = useMemo<ReadonlySet<TaskBoardColumnId>>(
    () =>
      new Set(
        pending ? TASK_BOARD_COLUMN_IDS.filter((id) => pendingKey.split(' ').includes(id)) : []
      ),
    [pending, pendingKey]
  )
  const { columns } = useTaskBoardColumns({
    items: folded.items,
    linkedPrs: folded.linkedPrs,
    workspaces: model.linearAttachmentWorkspaces,
    viewerLogin: model.githubViewerLogin,
    reviewRequestedKeys: feed.reviewRequestedKeys,
    tab: preferences.tab,
    search,
    hidden: preferences.hidden,
    now
  })
  useTaskBoardPrChecks(columns, model.repos, feed.patchChecks)
  // Keep the panel on the freshest copy of the selected task while it stays loaded.
  const selectedItem = selected
    ? (folded.items.find((item) => item.key === selected.key) ?? selected)
    : null
  const selectedCard = selected
    ? (Object.values(columns)
        .flat()
        .find((card) => card.item.key === selected.key) ?? null)
    : null

  const start = useCallback(
    (card: TaskBoardCard) => {
      const { source } = card.item
      if (source.provider === 'knotport') {
        // A planned item starts as its status picker does: In progress mails its bot one turn.
        if (source.kind === 'item' && source.item.status === 'planned') {
          void setBotItemsStatus(source.bot, [source.item.uid], 'working').catch(() =>
            toast.error(t('taskBoard.knotport.startFailed', 'Could not start the item.'))
          )
        } else {
          toast(t('taskBoard.knotport.workerStartsItself', 'A worker starts on its own.'))
        }
      } else if (source.provider === 'github') {
        model.handleUseWorkItem(source.item)
      } else if (source.provider === 'gitlab') {
        model.handleUseGitLabItem(source.item)
      } else {
        model.handleUseLinearItem(source.item)
      }
    },
    [model, t]
  )
  const openDetails = useCallback(
    (card: TaskBoardCard) => {
      const { source } = card.item
      if (source.provider === 'knotport' && source.kind === 'worker') {
        // A worker has no task page; its workspace is where its agent runs.
        if (source.worker.worktreeId) {
          activateAndRevealWorktree(source.worker.worktreeId, { navigationIntent: 'user-open' })
        }
        return
      }
      if (source.provider === 'gitlab') {
        // GitLab details are the existing dialog; leave the board's source and repo scope as they are.
        model.openTaskPage(
          {
            openGitLabWorkItem: source.item,
            openGitLabSourceContext: getTaskPageRepoSourceContext(
              getWorkItemRepo(model.repos, source.item),
              'gitlab',
              source.item.projectRef
            )
          },
          { recordTasksInteraction: false }
        )
        return
      }
      setSelected(card.item)
    },
    [model]
  )
  const actions = useMemo<TaskBoardCardActions>(
    () => ({
      openDetails,
      start,
      openWorkspace: (card) => {
        const { source } = card.item
        const worktreeId =
          card.workspace?.id ??
          (source.provider === 'knotport' && source.kind === 'worker'
            ? source.worker.worktreeId
            : null)
        if (worktreeId) {
          activateAndRevealWorktree(worktreeId, { navigationIntent: 'user-open' })
        }
      },
      openInBrowser: (card) => openAppHttpLink(card.item.url),
      copyLink: (card) => {
        window.api.ui
          .writeClipboardText(card.item.url)
          .then(() => toast.success(issueCopiedMessage('url')))
          .catch(() => toast.error(issueCopyFailedMessage('url')))
      },
      hide: (card) => {
        hideTaskBoardItem(card.item.key)
        if (selected?.key === card.item.key) {
          setSelected(null)
        }
        toast(
          t('taskBoard.hidden', '{{value0}} hidden from the board', { value0: card.item.ref }),
          {
            action: {
              label: t('common.undo', 'Undo'),
              onClick: () => unhideTaskBoardItem(card.item.key)
            }
          }
        )
      }
    }),
    [openDetails, start, selected, t]
  )

  const noProjects =
    preferences.source !== 'knotport' &&
    model.taskPickerGroups.length === 0 &&
    folded.items.length === 0 &&
    !pending
  return (
    <>
      {knotport.probes}
      <TaskBoardChrome
        model={model}
        preferences={preferences}
        search={search}
        onSearchChange={setSearch}
        refreshing={taskBoardRefreshing(feed.loads) || (pending && folded.items.length > 0)}
        onRefresh={feed.refresh}
        errors={feed.errors}
      />
      <RailPageBody className="flex-row">
        {noProjects ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <TaskPageProjectsEmptyState onLaunchAction={model.handleLaunchAddProjectAction} />
          </div>
        ) : (
          <TaskBoard
            columns={columns}
            collapsed={preferences.collapsed}
            selectedKey={selectedItem?.key ?? null}
            loadingColumns={loadingColumns}
            hasMore={feed.hasMore}
            loadingMore={feed.loadingMore}
            onLoadMore={feed.loadMore}
            onSelect={openDetails}
            actions={actions}
          />
        )}
        {selectedItem ? (
          <TaskBoardDetail
            item={selectedItem}
            card={selectedCard}
            onOpenWorkspace={actions.openWorkspace}
            repos={model.repos}
            linearSourceContext={model.linearTaskSourceContext}
            onUseGitHub={model.handleUseWorkItem}
            onUseLinear={model.handleUseLinearItem}
            onOpenLinearIssue={model.openRelatedLinearIssue}
            onClose={() => setSelected(null)}
          />
        ) : null}
      </RailPageBody>
    </>
  )
}
