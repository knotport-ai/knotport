import React from 'react'
import {
  ArrowRight,
  Check,
  CircleX,
  ExternalLink,
  EyeOff,
  FolderOpen,
  GitMerge,
  GitPullRequestClosed,
  Link,
  PanelRight,
  UserPlus,
  X
} from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { TaskBoardCard } from './use-task-board-columns'
import { taskBoardCardCloses, type TaskBoardCardClose } from './TaskBoardCardCloseActions'

export type TaskBoardCardActions = {
  openDetails: (card: TaskBoardCard) => void
  openWorkspace: (card: TaskBoardCard) => void
  start: (card: TaskBoardCard) => void
  openInBrowser: (card: TaskBoardCard) => void
  copyLink: (card: TaskBoardCard) => void
  hide: (card: TaskBoardCard) => void
  /** Done, Cancel or Dismiss for a Knotport item, from its hover actions or this menu. */
  close: (card: TaskBoardCard, close: TaskBoardCardClose) => void
}

function providerLabel(card: TaskBoardCard, t: ReturnType<typeof useTranslate>): string {
  switch (card.item.provider) {
    case 'knotport':
      return ''
    case 'gitlab':
      return t('taskBoard.menu.openOnGitLab', 'Open on GitLab')
    case 'linear':
      return t('taskBoard.menu.openInLinear', 'Open in Linear')
    case 'github':
      return t('taskBoard.menu.openOnGitHub', 'Open on GitHub')
  }
}

export function TaskBoardCardMenu({
  card,
  actions,
  onOpenChange,
  children
}: {
  card: TaskBoardCard
  actions: TaskBoardCardActions
  onOpenChange: (open: boolean) => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const { item } = card
  const openPR = item.kind === 'pr' && item.state === 'open'
  const finished = card.column === 'done'
  const { source } = item
  const knotportItem = source.provider === 'knotport' && source.kind === 'item' ? source.item : null
  const worker = source.provider === 'knotport' && source.kind === 'worker' ? source.worker : null
  const closes = taskBoardCardCloses(card)
  const canStart = knotportItem
    ? knotportItem.status === 'planned'
    : !worker && !card.workspace && !finished
  return (
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuLabel className="font-mono">{item.ref}</ContextMenuLabel>
        <ContextMenuItem onSelect={() => actions.openDetails(card)}>
          <PanelRight />
          {t('taskBoard.menu.openDetails', 'Open details')}
        </ContextMenuItem>
        {card.workspace || worker?.worktreeId ? (
          <ContextMenuItem onSelect={() => actions.openWorkspace(card)}>
            <FolderOpen />
            {t('taskBoard.menu.openWorkspace', 'Open workspace')}
          </ContextMenuItem>
        ) : null}
        {canStart ? (
          <ContextMenuItem onSelect={() => actions.start(card)}>
            <ArrowRight />
            {knotportItem
              ? t('taskBoard.menu.startItem', 'Start')
              : t('taskBoard.menu.startWorkspace', 'Start workspace')}
          </ContextMenuItem>
        ) : null}
        {item.url ? (
          <>
            <ContextMenuItem onSelect={() => actions.openInBrowser(card)}>
              <ExternalLink />
              {providerLabel(card, t)}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => actions.copyLink(card)}>
              <Link />
              {t('taskBoard.menu.copyLink', 'Copy link')}
            </ContextMenuItem>
          </>
        ) : null}
        <ContextMenuSeparator />
        {openPR ? (
          <>
            <ContextMenuItem onSelect={() => actions.openDetails(card)}>
              <GitMerge />
              {t('taskBoard.menu.merge', 'Merge…')}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => actions.openDetails(card)}>
              <UserPlus />
              {t('taskBoard.menu.requestReview', 'Request review…')}
            </ContextMenuItem>
          </>
        ) : null}
        {closes ? (
          <>
            <ContextMenuItem
              onSelect={() => actions.close(card, { kind: 'done', from: null, point: null })}
            >
              <Check />
              {t('bots.items.row.done', 'Done')}
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() =>
                actions.close(card, {
                  kind: closes.dismiss ? 'dismiss' : 'cancel',
                  from: null,
                  point: null
                })
              }
            >
              <X />
              {closes.dismiss
                ? t('bots.items.dismiss.action', 'Dismiss')
                : t('bots.items.row.cancel', 'Cancel')}
            </ContextMenuItem>
          </>
        ) : null}
        <ContextMenuItem onSelect={() => actions.hide(card)}>
          <EyeOff />
          {t('taskBoard.menu.hide', 'Hide from board')}
        </ContextMenuItem>
        {finished || source.provider === 'knotport' ? null : (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => actions.openDetails(card)}>
              {item.kind === 'pr' ? <GitPullRequestClosed /> : <CircleX />}
              {item.kind === 'pr'
                ? t('taskBoard.menu.closePullRequest', 'Close pull request…')
                : t('taskBoard.menu.closeIssue', 'Close issue…')}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}
