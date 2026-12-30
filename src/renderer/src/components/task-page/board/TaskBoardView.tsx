import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { RailPageBody } from '@/components/rail-page/RailPage'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import {
  issueCopiedMessage,
  issueCopyFailedMessage
} from '@/components/clipboard/issue-copy-target-messages'
import type { TaskPageComposerActionsModel } from '../use-task-page-composer-actions'
import { TaskDetailOverlay } from '../TaskDetailOverlay'
import { TaskPageProjectsEmptyState } from '../TaskPageProjectsEmptyState'
import { TaskBoardChrome } from './TaskBoardChrome'
import { TaskQuadrant } from '../quadrant/TaskQuadrant'
import { Button } from '@/components/ui/button'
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
import {
  useTaskBoardCardClose,
  useTaskBoardHideExit,
  useVisibleTaskBoardColumns
} from './use-task-board-card-close'
import { TaskBoardListRow } from './TaskBoardListRow'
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
    preferences.source === 'all' || preferences.source === 'knotport',
    model.taskPageActive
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
  const { columns: boardColumns } = useTaskBoardColumns({
    items: folded.items,
    linkedPrs: folded.linkedPrs,
    workspaces: model.linearAttachmentWorkspaces,
    viewerLogin: model.githubViewerLogin,
    reviewRequestedKeys: feed.reviewRequestedKeys,
    tab: preferences.tab,
    // Filtering the plane after placement keeps tasks from changing quadrants while typing.
    search: preferences.view === 'quadrant' ? '' : search,
    hidden: preferences.hidden,
    now
  })
  useTaskBoardPrChecks(boardColumns, model.repos, feed.patchChecks, model.taskPageActive)
  // Cards the owner just closed leave every view at once, before their host's read moves them.
  const columns = useVisibleTaskBoardColumns(boardColumns)
  // Keep the panel on the freshest copy of the selected task while it stays loaded.
  const selectedItem = selected
    ? (folded.items.find((item) => item.key === selected.key) ?? selected)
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
  const openDetails = useCallback((card: TaskBoardCard) => setSelected(card.item), [])
  const closeCard = useTaskBoardCardClose(
    useCallback(
      (card: TaskBoardCard) =>
        setSelected((current) => (current?.key === card.item.key ? null : current)),
      []
    )
  )
  const hideExit = useTaskBoardHideExit()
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
      close: closeCard,
      hide: (card) => {
        hideExit(card)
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
    [openDetails, start, selected, t, closeCard, hideExit]
  )

  const detail = (item: TaskBoardItem, onClose: () => void) => (
    <TaskBoardDetail
      item={item}
      floating
      onUseGitLab={model.handleUseGitLabItem}
      card={
        Object.values(columns)
          .flat()
          .find((card) => card.item.key === item.key) ?? null
      }
      onOpenWorkspace={actions.openWorkspace}
      repos={model.repos}
      linearSourceContext={model.linearTaskSourceContext}
      onUseGitHub={model.handleUseWorkItem}
      onUseLinear={model.handleUseLinearItem}
      onOpenLinearIssue={model.openRelatedLinearIssue}
      onClose={onClose}
    />
  )
  const noProjects =
    preferences.source !== 'knotport' &&
    !(preferences.view === 'quadrant' && preferences.source === 'all') &&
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
      <RailPageBody className="relative flex-row">
        {noProjects ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <TaskPageProjectsEmptyState onLaunchAction={model.handleLaunchAddProjectAction} />
          </div>
        ) : preferences.view === 'quadrant' ? (
          <TaskQuadrant
            includeWork={preferences.source === 'all' || preferences.source === 'knotport'}
            linearHost={model.linearTaskSourceContext?.hostId}
            search={search}
            columns={columns}
            active={model.taskPageActive}
            detail={detail}
            loading={pending}
            more={
              feed.hasMore && (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={feed.loadingMore}
                  onClick={feed.loadMore}
                >
                  {t('taskBoard.loadMore', 'Load more')}
                </Button>
              )
            }
          />
        ) : preferences.view === 'list' ? (
          <div
            data-exit-motion-scope=""
            className="min-w-0 flex-1 overflow-y-auto scroll-stable scrollbar-sleek"
          >
            {TASK_BOARD_COLUMN_IDS.flatMap((id) =>
              columns[id].map((card) => (
                <TaskBoardListRow
                  key={card.item.key}
                  id={id}
                  card={card}
                  selected={selectedItem?.key === card.item.key}
                  onOpen={openDetails}
                  onClose={closeCard}
                />
              ))
            )}
            {!pending && Object.values(columns).every((cards) => !cards.length) && (
              <p className="p-6 text-sm text-muted-foreground">
                {t('taskBoard.empty.todo', 'No open tasks')}
              </p>
            )}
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
        {preferences.view !== 'quadrant' && model.taskPageActive && selectedItem && (
          <TaskDetailOverlay itemKey={selectedItem.key} onClose={() => setSelected(null)}>
            {detail(selectedItem, () => setSelected(null))}
          </TaskDetailOverlay>
        )}
      </RailPageBody>
    </>
  )
}
