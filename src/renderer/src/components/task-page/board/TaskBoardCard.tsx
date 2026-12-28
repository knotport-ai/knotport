import { ReviewStateIcon, getReviewStateTone } from '@/components/github/review-state-presentation'
import React from 'react'
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  CircleDot,
  Clock3,
  Github,
  Gitlab,
  Minus
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { BadgeOverflow } from '@/components/ui/badge'
import { StatusBadge, statusInk, type StatusBadgeTone } from '@/components/ui/status-badge'
import { GitHubUserAvatar } from '@/components/github/github-user-avatar'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { LinearIcon } from '@/components/task-page/task-page-localized-options'
import { getChecksLabel, getChecksPillTone } from '../task-page-checks-pill'
import { getProviderChecksOutcome } from '../../../../../shared/source-control/checks/provider-check-summary'
import type { TaskBoardCard as TaskBoardCardModel } from './use-task-board-columns'
import { KnotportCardHead, KnotportCardMeta, LinkedPrChip } from './TaskBoardKnotportParts'
import {
  TaskBoardCardCloseActions,
  taskBoardCardCloses,
  type TaskBoardCardClose
} from './TaskBoardCardCloseActions'

/** Over the head row's right end, where the time gives way to them. */
const CLOSE_ACTIONS =
  'pointer-events-none absolute right-1.5 top-[5px] flex items-center gap-0.5 opacity-0 group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-focus-visible/card:pointer-events-auto group-focus-visible/card:opacity-100 group-has-[:focus-visible]/card:pointer-events-auto group-has-[:focus-visible]/card:opacity-100'

const MAX_LABELS = 2

function SourceIcon({ provider }: { provider: TaskBoardCardModel['item']['provider'] }) {
  const className = 'size-3 shrink-0 text-muted-foreground'
  if (provider === 'knotport') {
    return null
  }
  if (provider === 'linear') {
    return <LinearIcon className={className} />
  }
  return provider === 'gitlab' ? <Gitlab className={className} /> : <Github className={className} />
}

function KindIcon({ item }: { item: TaskBoardCardModel['item'] }) {
  if (item.provider === 'linear' || item.provider === 'knotport') {
    return null
  }
  if (item.kind === 'pr') {
    return <ReviewStateIcon state={item.state} />
  }
  return (
    <CircleDot
      className={cn(
        'size-3 shrink-0',
        item.state === 'closed' ? statusInk.neutral : statusInk.success
      )}
      aria-hidden
    />
  )
}

function CardAvatar({ card }: { card: TaskBoardCardModel }) {
  if (card.agent === 'working' || card.agent === 'waiting') {
    return (
      <span className="flex size-4.5 shrink-0 items-center justify-center rounded-[3px] bg-foreground/10 text-foreground">
        <Bot className="size-3" strokeWidth={1.75} aria-hidden />
      </span>
    )
  }
  const person = card.item.assignee
  if (person) {
    return (
      <GitHubUserAvatar
        // Why: a non-GitHub name must not resolve to a github.com avatar; initials stand in.
        login={card.item.provider === 'github' ? person.login : ''}
        name={person.name ?? person.login}
        avatarUrl={person.avatarUrl}
        title={person.name ?? person.login}
        className="size-4.5"
      />
    )
  }
  return null
}

function stateBadge(
  card: TaskBoardCardModel,
  t: Translate
): { label: string; tone: StatusBadgeTone } | null {
  const { item } = card
  if (card.column === 'done') {
    if (item.state === 'merged') {
      return {
        label: t('auto.components.github.pr.merge.state.83ecdbb4a6', 'Merged'),
        tone: getReviewStateTone(item.state)
      }
    }
    return {
      label: item.providerStateName ?? t('auto.components.TaskPage.d09bf34db7', 'Closed'),
      tone: item.kind === 'pr' ? getReviewStateTone(item.state) : 'neutral'
    }
  }
  if (card.column === 'needs-you' && card.agent !== 'waiting') {
    return { label: t('taskBoard.card.reviewRequested', 'Review requested'), tone: 'warning' }
  }
  if (card.agent === 'failed') {
    return { label: t('sidebar.cardSlot.failedLabel', 'Last turn failed'), tone: 'error' }
  }
  if (item.kind === 'pr' && item.state === 'open') {
    if (item.reviewDecision === 'approved') {
      return { label: t('taskBoard.card.approved', 'Approved'), tone: 'success' }
    }
    if (item.reviewDecision === 'changes_requested') {
      return { label: t('taskBoard.card.changesRequested', 'Changes requested'), tone: 'error' }
    }
  }
  if (item.kind === 'pr' && item.state === 'draft') {
    return { label: t('auto.components.TaskPage.054bf695cc', 'Draft'), tone: 'neutral' }
  }
  if (card.agent === 'working' || card.agent === 'waiting') {
    return null
  }
  return {
    label: item.providerStateName ?? t('auto.components.TaskPage.606a85c774', 'Open'),
    tone: item.kind === 'pr' ? getReviewStateTone(item.state) : 'neutral'
  }
}

function ChecksPill({ card }: { card: TaskBoardCardModel }) {
  const t = useTranslate()
  const summary = card.item.checksSummary
  if (card.item.kind !== 'pr' || !summary || card.column === 'done') {
    return null
  }
  const outcome = getProviderChecksOutcome(summary)
  const Icon =
    outcome === 'success'
      ? CheckCircle2
      : outcome === 'failure'
        ? AlertCircle
        : outcome === 'pending'
          ? Clock3
          : Minus
  return (
    <StatusBadge
      variant="wash"
      compact
      className="max-w-full"
      tone={getChecksPillTone({ checksSummary: summary })}
      icon={<Icon className="size-3" />}
    >
      <span className="truncate">{getChecksLabel({ checksSummary: summary }, t)}</span>
    </StatusBadge>
  )
}

export type TaskBoardCardProps = {
  card: TaskBoardCardModel
  selected: boolean
  focused: boolean
  contextOpen: boolean
  dragging: boolean
  onOpen: (card: TaskBoardCardModel) => void
  onFocusCard: (card: TaskBoardCardModel) => void
  onCardDragStart: (card: TaskBoardCardModel, event: React.DragEvent<HTMLDivElement>) => void
  onCardDragEnd: () => void
  /** Done, Cancel or Dismiss from the card's hover actions (Knotport items only). */
  onClose?: (card: TaskBoardCardModel, close: TaskBoardCardClose) => void
}

export const TaskBoardCard = React.memo(
  React.forwardRef<HTMLDivElement, TaskBoardCardProps & React.HTMLAttributes<HTMLDivElement>>(
    function TaskBoardCard(
      {
        card,
        selected,
        focused,
        contextOpen,
        dragging,
        onOpen,
        onFocusCard,
        onCardDragStart,
        onCardDragEnd,
        onClose,
        ...rest
      },
      ref
    ) {
      const t = useTranslate()
      const { item } = card
      const knotport = item.provider === 'knotport'
      const closable = Boolean(onClose && taskBoardCardCloses(card))
      const badge = knotport ? null : stateBadge(card, t)
      const labels = item.labels.slice(0, MAX_LABELS)
      return (
        <div
          ref={ref}
          role="button"
          tabIndex={focused ? 0 : -1}
          data-task-board-card={item.key}
          data-exit-motion-item="card"
          aria-current={selected ? 'true' : undefined}
          aria-label={`${knotport && item.source.provider === 'knotport' && item.source.kind === 'item' ? `${item.source.bot.name} ` : ''}${item.ref} ${item.title}`}
          draggable
          onDragStart={(event) => onCardDragStart(card, event)}
          onDragEnd={onCardDragEnd}
          onClick={() => onOpen(card)}
          onFocus={() => onFocusCard(card)}
          className={cn(
            // Borderless card on the column's tint; hover and selection only change the fill.
            'flex cursor-pointer flex-col gap-1.5 rounded-[10px] bg-surface-raised shadow-surface-raised px-2.5 pt-2 pb-2.5 text-left outline-none transition-[background-color,opacity]',
            'hover:bg-list-row-hover focus-visible:ring-2 focus-visible:ring-ring/50',
            selected && 'bg-list-row-selected hover:bg-list-row-selected',
            contextOpen && 'bg-list-row-selected',
            dragging && 'opacity-50',
            'group/card relative'
          )}
          {...rest}
        >
          {knotport ? (
            <KnotportCardHead card={card} actionsOnHover={closable} />
          ) : (
            <div className="flex h-4.5 min-w-0 items-center gap-1.5">
              <SourceIcon provider={item.provider} />
              <KindIcon item={item} />
              <span className="min-w-0 truncate font-mono text-2xs text-muted-foreground">
                {item.ref}
              </span>
              <span className="flex-1" />
              <CardAvatar card={card} />
            </div>
          )}
          <div className="line-clamp-2 text-settings-body font-medium leading-snug text-foreground">
            {item.title}
          </div>
          {knotport ? (
            <div className="flex min-h-4 min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
              <KnotportCardMeta card={card} />
            </div>
          ) : null}
          {card.linkedPr ? <LinkedPrChip pr={card.linkedPr} /> : null}
          {knotport ? null : (
            <div className="flex min-h-4 min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
              {card.agent === 'working' ? (
                <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
                  <AgentWorkingSpinner quiet />
                  {t('sidebar.cardSlot.working', 'Working')}
                </span>
              ) : null}
              {card.agent === 'waiting' ? (
                <StatusBadge variant="wash" tone="warning">
                  {t('sidebar.cardSlot.needsYou', 'Needs you')}
                </StatusBadge>
              ) : null}
              {badge ? (
                <StatusBadge variant="wash" tone={badge.tone}>
                  {badge.label}
                </StatusBadge>
              ) : null}
              <ChecksPill card={card} />
              {labels.map((label) => (
                <StatusBadge key={label} variant="tag" className="max-w-28">
                  <span className="truncate">{label}</span>
                </StatusBadge>
              ))}
              <BadgeOverflow
                variant="tag"
                focusable={false}
                hidden={item.labels.slice(MAX_LABELS)}
              />
            </div>
          )}
          {closable && onClose ? (
            <TaskBoardCardCloseActions card={card} className={CLOSE_ACTIONS} onClose={onClose} />
          ) : null}
        </div>
      )
    }
  )
)
