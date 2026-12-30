// What every bot on one computer proposed, in its Superagent's chat: a few to decide, the rest folded
// under them. The card only names them; each is read live from its own bot and answered to it.
import { useContext, useMemo, useState } from 'react'
import { ChevronRight, Goal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../../../shared/bot-types'
import {
  goalRollupCounts,
  goalRollupRefs,
  type GoalRollupCard,
  type GoalRollupFilterReason
} from '../../../../../shared/bots/bot-goal-rollup-cards'
import { proposalOutcome } from '../../bots/goals/bot-goal-copy'
import { useBriefedProposals } from '../../bots/goals/use-briefed-proposals'
import { useNativeChatDisclosure } from '../messages/disclosure/native-chat-disclosure-store'
import { NativeChatEventRow } from '../messages/events/NativeChatEventRow'
import { NativeChatToolRunWindowContext } from '../tools/runs/native-chat-tool-run-window-context'
import { NativeChatGoalBotName } from './NativeChatGoalBotName'
import { NativeChatGoalCardSurface } from './NativeChatGoalCardSurface'
import { NativeChatGoalUnread } from './NativeChatGoalRowParts'
import { NativeChatGoalRollupRow, type GoalRollupReading } from './NativeChatGoalRollupRow'

type Filtered = GoalRollupCard['filtered'][number]

function headingOf(card: GoalRollupCard, t: Translate): string {
  switch (card.briefing) {
    case 'morning':
      return t('bots.goals.rollup.morning', 'Morning briefing')
    case 'afternoon':
      return t('bots.goals.rollup.afternoon', 'Afternoon briefing')
    case 'urgent':
      return t('bots.goals.rollup.urgent', 'From {{bot}}, sooner than the briefing', {
        bot: card.rows[0]?.botName ?? ''
      })
  }
}

function filteredBecause(reason: GoalRollupFilterReason, t: Translate): string {
  switch (reason) {
    case 'routine':
      return t('bots.goals.rollup.reason.routine', 'Routine')
    case 'already_moving':
      return t('bots.goals.rollup.reason.moving', 'Already under way')
    case 'thin_evidence':
      return t('bots.goals.rollup.reason.thin', 'Little to go on')
    case 'not_timely':
      return t('bots.goals.rollup.reason.later', 'Can wait')
  }
}

export function NativeChatGoalRollupCard({
  card,
  timestamp,
  fallback
}: {
  card: GoalRollupCard
  timestamp: number | null
  fallback: string
}): React.JSX.Element {
  const superagent = useBots().find(({ id }) => id === card.botId)
  return superagent ? (
    <GoalRollup card={card} superagent={superagent} />
  ) : (
    <NativeChatEventRow icon={<Goal className="size-3.5" aria-hidden />} timestamp={timestamp}>
      {fallback}
    </NativeChatEventRow>
  )
}

function GoalRollup({
  card,
  superagent
}: {
  card: GoalRollupCard
  superagent: Bot
}): React.JSX.Element {
  const t = useTranslate()
  const now = useNow(60_000)
  const listed = useBots()
  const { hostId } = superagent
  const refs = useMemo(() => goalRollupRefs(card), [card])
  const { proposals, unread, offline, failed, retry } = useBriefedProposals(hostId, refs)
  const bots = useMemo(
    () => new Map(listed.filter((bot) => bot.hostId === hostId).map((bot) => [bot.id, bot])),
    [listed, hostId]
  )
  const { findActive } = useContext(NativeChatToolRunWindowContext)
  const more = useNativeChatDisclosure(`${card.rollupId}:more`, false)
  const filtered = useNativeChatDisclosure(`${card.rollupId}:filtered`, false)
  // Find searches drawn text, so what is folded is drawn while it has a query.
  const showsMore = card.more.length > 0 && (more.open || findActive)
  const showsFiltered = card.filtered.length > 0 && (filtered.open || findActive)
  const reading: GoalRollupReading = {
    superagentId: card.botId,
    rollupId: card.rollupId,
    bots,
    proposals,
    unread,
    offline,
    now
  }
  const counts = goalRollupCounts(card)
  const quiet = 'text-xs leading-[max(18px,1.5em)] text-muted-foreground'
  const folds = card.more.length > 0 || card.filtered.length > 0
  return (
    <NativeChatGoalCardSurface
      heading={headingOf(card, t)}
      aside={
        card.briefing === 'urgent'
          ? undefined
          : t('bots.goals.rollup.from', '{{proposals}} from {{count}} bots', {
              proposals: counts.proposals,
              count: counts.bots,
              defaultValue_one: '{{proposals}} from {{count}} bot'
            })
      }
    >
      {card.summary ? (
        <p className="pt-0.5 pb-2 text-sm leading-[max(18px,1.44em)] [overflow-wrap:anywhere]">
          {card.summary}
        </p>
      ) : null}
      <div className={cn('divide-y divide-border', card.summary && 'border-t border-border')}>
        {card.rows.map((row) => (
          <NativeChatGoalRollupRow key={row.id} row={row} reading={reading} />
        ))}
        {folds || card.waiting > 0 ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2 last:pb-0">
            {folds ? (
              // Out by a button's padding and its chevron's blank edge, so the chevron stands on the
              // text's edge.
              <div className="-ml-[min(calc(var(--spacing)*3),var(--chat-card-bleed,15px))] flex min-w-0 flex-wrap gap-x-1">
                {card.more.length > 0 ? (
                  <Fold open={showsMore} onToggle={() => more.setOpen(!more.open)}>
                    {t('bots.goals.rollup.more', '{{count}} more', { count: card.more.length })}
                  </Fold>
                ) : null}
                {card.filtered.length > 0 ? (
                  <Fold open={showsFiltered} onToggle={() => filtered.setOpen(!filtered.open)}>
                    {t('bots.goals.rollup.filtered', '{{count}} filtered', {
                      count: card.filtered.length
                    })}
                  </Fold>
                ) : null}
              </div>
            ) : null}
            {card.waiting > 0 ? (
              <p className={quiet}>
                {t('bots.goals.rollup.waiting', '{{count}} still waiting in earlier briefings', {
                  count: card.waiting
                })}
              </p>
            ) : null}
          </div>
        ) : null}
        {showsMore
          ? card.more.map((row) => (
              <NativeChatGoalRollupRow key={row.id} row={row} reading={reading} />
            ))
          : null}
        {showsFiltered ? (
          <div className="flex min-w-0 flex-col gap-0.5 py-2 last:pb-0">
            {card.filtered.map((row) => (
              <FilteredRow key={row.id} row={row} reading={reading} />
            ))}
          </div>
        ) : null}
        {card.handledCount > 0 ? (
          <p className={cn(quiet, 'py-2.5 last:pb-0 [overflow-wrap:anywhere]')}>
            {t('bots.goals.card.handled', 'Handled without asking ({{count}}): {{what}}', {
              count: card.handledCount,
              what: card.handled.join('; ')
            })}
          </p>
        ) : null}
        {offline || failed ? (
          <div className="py-2 last:pb-0">
            <NativeChatGoalUnread
              botName={superagent.name}
              offline={offline}
              failed={failed}
              onRetry={retry}
            />
          </div>
        ) : null}
      </div>
    </NativeChatGoalCardSurface>
  )
}

function Fold({
  open,
  onToggle,
  children
}: {
  open: boolean
  onToggle: () => void
  children: string
}): React.JSX.Element {
  return (
    <Button variant="ghost-muted-inset" size="xs-answer" aria-expanded={open} onClick={onToggle}>
      <ChevronRight
        className={cn('size-3 transition-transform', open && 'rotate-90')}
        aria-hidden
      />
      {children}
    </Button>
  )
}

/** One put aside, in a line with why; Show brings it back whole, with its answers. */
function FilteredRow({
  row,
  reading
}: {
  row: Filtered
  reading: GoalRollupReading
}): React.JSX.Element {
  const t = useTranslate()
  const shown = useNativeChatDisclosure(`${reading.rollupId}:shown:${row.id}`, false)
  const [pressed, setPressed] = useState(false)
  if (shown.open) {
    return <NativeChatGoalRollupRow row={row} reading={reading} focused={pressed} />
  }
  const proposal = reading.proposals.get(row.id)
  const outcome = proposal ? proposalOutcome(proposal, t) : null
  return (
    <div className="flex min-h-6 min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <span className="max-w-[40%] shrink-0">
        <NativeChatGoalBotName bot={reading.bots.get(row.botId)} name={row.botName} quiet />
      </span>
      <span
        className={cn('min-w-0 flex-1 truncate', outcome === null && 'text-foreground')}
        title={proposal?.title ?? row.title}
      >
        {proposal?.title ?? row.title}
      </span>
      <span className="shrink-0">{outcome ?? filteredBecause(row.reason, t)}</span>
      <Button
        variant="ghost-muted-inset"
        size="xs-answer"
        className="-mr-[min(calc(var(--spacing)*2),var(--chat-card-bleed,15px))]"
        onClick={() => {
          setPressed(true)
          shown.setOpen(true)
        }}
      >
        {t('bots.goals.rollup.show', 'Show')}
      </Button>
    </div>
  )
}
