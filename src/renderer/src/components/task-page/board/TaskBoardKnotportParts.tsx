import React from 'react'
import { AlertCircle, Bot as BotIcon, CheckCircle2, Clock3, Github } from 'lucide-react'
import { getCheckStatusTone, ReviewStateIcon } from '@/components/github/review-state-presentation'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { StatusBadge, type StatusBadgeTone } from '@/components/ui/status-badge'
import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import { BotItemOwnerActionLine } from '@/components/bots/items/BotItemOwnerAction'
import {
  botItemOwnerActionLabel,
  resolveBotItemOwnerActionFromQuestion
} from '../../../../../shared/bots/bot-item-owner-action'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { getChecksLabel, getChecksPillTone } from '../task-page-checks-pill'
import { getProviderChecksOutcome } from '../../../../../shared/source-control/checks/provider-check-summary'
import type { TaskBoardCard } from './use-task-board-columns'
import type { TaskBoardLinkedPr } from './task-board-fold'

function agentName(agent: string | null | undefined, t: Translate): string {
  return agent
    ? agent.charAt(0).toLocaleUpperCase() + agent.slice(1)
    : t('taskBoard.knotport.worker', 'Worker')
}

export function AgentTile(): React.JSX.Element {
  return (
    <span className="flex size-4.5 shrink-0 items-center justify-center rounded-[3px] bg-foreground/10 text-foreground">
      <BotIcon className="size-3" strokeWidth={1.75} aria-hidden />
    </span>
  )
}

/** Hover or keyboard focus on a closable card hands its time to the Done and Cancel actions. */
const GIVES_WAY_ON_HOVER =
  'group-hover/card:invisible group-focus-visible/card:invisible group-has-[:focus-visible]/card:invisible'

/** Bot face and name with the item number; a standalone worker shows its agent instead. */
export function KnotportCardHead({
  card,
  actionsOnHover = false
}: {
  card: TaskBoardCard
  /** The card shows Done and Cancel on hover, over the time. */
  actionsOnHover?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const { source } = card.item
  if (source.provider !== 'knotport') {
    return null
  }
  if (source.kind === 'worker') {
    return (
      <div className="flex h-4.5 min-w-0 items-center gap-1.5">
        <AgentTile />
        <span className="min-w-0 truncate text-2xs font-medium text-foreground">
          {agentName(source.worker.agentLabel, t)}
        </span>
        <span className="text-2xs text-muted-foreground">
          {t('taskBoard.knotport.workerKind', 'worker')}
        </span>
      </div>
    )
  }
  return (
    <div className="flex h-4.5 min-w-0 items-center gap-1.5">
      <BotAvatar bot={source.bot} className="size-4.5" />
      <span className="min-w-0 truncate text-2xs font-medium text-foreground">
        {source.bot.name}
      </span>
      <BotItemStatusGlyph status={source.item.status} />
      <span className="shrink-0 font-mono text-2xs text-muted-foreground">{card.item.ref}</span>
      <span className="flex-1" />
      <span
        className={cn('flex shrink-0 items-center gap-1.5', actionsOnHover && GIVES_WAY_ON_HOVER)}
      >
        <time
          className="shrink-0 text-2xs text-muted-foreground"
          dateTime={new Date(source.item.createdAt).toISOString()}
        >
          {new Date(source.item.createdAt).toLocaleTimeString(undefined, {
            hour: 'numeric',
            minute: '2-digit'
          })}
        </time>
        {card.agent === 'working' ? <AgentTile /> : null}
      </span>
    </div>
  )
}

function LiveWorker({ label }: { label: string }): React.JSX.Element {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
      <AgentWorkingSpinner quiet />
      <span className="truncate">{label}</span>
    </span>
  )
}

/** Status, intent and live work for a Knotport card. */
export function KnotportCardMeta({ card }: { card: TaskBoardCard }): React.JSX.Element | null {
  const t = useTranslate()
  const { source } = card.item
  if (source.provider !== 'knotport') {
    return null
  }
  if (source.kind === 'worker') {
    const { worker } = source
    if (card.column === 'needs-you') {
      return (
        <StatusBadge variant="wash" tone="warning">
          {t('sidebar.cardSlot.needsYou', 'Needs you')}
        </StatusBadge>
      )
    }
    if (card.column === 'done') {
      return worker.dispatchStatus === 'completed' ? (
        <StatusBadge tone="success">{t('taskBoard.knotport.completed', 'Completed')}</StatusBadge>
      ) : (
        <StatusBadge tone="error">{t('taskBoard.knotport.failed', 'Failed')}</StatusBadge>
      )
    }
    return card.agent === 'working' ? (
      <LiveWorker label={t('sidebar.cardSlot.working', 'Working')} />
    ) : (
      <StatusBadge>{t('taskBoard.knotport.queued', 'Queued')}</StatusBadge>
    )
  }
  const { item } = source
  const liveWorker = item.links.find((link) => link.kind === 'dispatch' && link.state === 'working')
  switch (item.status) {
    case 'needs_you': {
      const intent = item.question
        ? resolveBotItemOwnerActionFromQuestion(item.question).intent
        : null
      return (
        <>
          <StatusBadge variant="wash" tone="warning">
            {t('bots.items.status.needsYou', 'Needs you')}
          </StatusBadge>
          {intent ? (
            <StatusBadge variant="tag">{botItemOwnerActionLabel(intent, t)}</StatusBadge>
          ) : null}
          {item.question ? <BotItemOwnerActionLine question={item.question} /> : null}
        </>
      )
    }
    case 'working':
      return liveWorker && liveWorker.kind === 'dispatch' ? (
        <LiveWorker
          label={t('taskBoard.knotport.agentWorking', '{{value0}} working', {
            value0: agentName(liveWorker.agent, t)
          })}
        />
      ) : (
        <StatusBadge>{t('bots.items.status.working', 'In progress')}</StatusBadge>
      )
    case 'waiting':
      return (
        <>
          <StatusBadge tone="warning">
            {card.column === 'in-review'
              ? t('taskBoard.knotport.waitingOnPr', 'Waiting on PR')
              : t('bots.items.status.waiting', 'Waiting')}
          </StatusBadge>
          {item.wait?.text && card.column !== 'in-review' ? (
            <span className="min-w-0 truncate text-2xs text-muted-foreground">
              {item.wait.text}
            </span>
          ) : null}
        </>
      )
    case 'planned':
      return <StatusBadge>{t('bots.items.status.planned', 'Planned')}</StatusBadge>
    case 'done':
      return <StatusBadge tone="success">{t('bots.items.status.done', 'Done')}</StatusBadge>
    case 'canceled':
      return <StatusBadge>{t('bots.items.status.canceled', 'Canceled')}</StatusBadge>
  }
}

function checksFromWord(word: string | null, t: Translate) {
  switch (word) {
    case 'success':
      return {
        tone: getCheckStatusTone(word),
        label: t('taskBoard.knotport.checksPassing', 'Checks passing'),
        Icon: CheckCircle2
      }
    case 'failure':
      return {
        tone: getCheckStatusTone(word),
        label: t('taskBoard.knotport.checksFailing', 'Checks failing'),
        Icon: AlertCircle
      }
    case 'pending':
      return {
        tone: getCheckStatusTone(word),
        label: t('taskBoard.knotport.checksPending', 'Checks pending'),
        Icon: Clock3
      }
    case null:
      break
  }
  return null
}

/** The item's PR on its card: its reference and checks, from the folded PR row when the board had one. */
export function LinkedPrChip({ pr }: { pr: TaskBoardLinkedPr }): React.JSX.Element {
  const t = useTranslate()
  const shortRef = pr.ref.includes('/') ? pr.ref.slice(pr.ref.indexOf('/') + 1) : pr.ref
  let checks: { tone: StatusBadgeTone; label: string; Icon: typeof CheckCircle2 } | null = null
  if (pr.checksSummary && pr.state !== 'merged' && pr.state !== 'closed') {
    const outcome = getProviderChecksOutcome(pr.checksSummary)
    checks = {
      tone: getChecksPillTone({ checksSummary: pr.checksSummary }),
      label: getChecksLabel({ checksSummary: pr.checksSummary }, t),
      Icon: outcome === 'success' ? CheckCircle2 : outcome === 'failure' ? AlertCircle : Clock3
    }
  } else if (pr.state !== 'merged' && pr.state !== 'closed') {
    checks = checksFromWord(pr.checksWord, t)
  }
  return (
    <div className="flex min-w-0 items-center gap-1.5 rounded-md bg-surface-inner px-1.5 py-1 text-2xs text-muted-foreground">
      <Github className="size-3 shrink-0" aria-hidden />
      <ReviewStateIcon state={pr.state} />
      <span className="shrink-0 font-mono">{shortRef}</span>
      {pr.state === 'merged' ? (
        <StatusBadge variant="wash" tone="merged">
          {t('auto.components.github.pr.merge.state.83ecdbb4a6', 'Merged')}
        </StatusBadge>
      ) : null}
      {checks ? (
        <StatusBadge
          variant="wash"
          compact
          className="ml-auto shrink"
          tone={checks.tone}
          icon={<checks.Icon className="size-3" />}
        >
          <span className="truncate">{checks.label}</span>
        </StatusBadge>
      ) : null}
    </div>
  )
}
