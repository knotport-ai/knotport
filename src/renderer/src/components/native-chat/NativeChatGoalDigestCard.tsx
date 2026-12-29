// What a bot's goals bring its owner: a digest at its set time, or one proposal that could not wait.
// Each proposal is answered here, in the panel or on its item, and reads the same in all three.
// One faint surface reaches past the column by its own padding, so every line in it, and Go ahead,
// starts on the same edge as the chat's text.
import { Goal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../../shared/bot-types'
import type { GoalDigestCard, GoalUrgentCard } from '../../../../shared/bots/bot-goal-cards'
import { BotProposalCard } from '../bots/goals/BotProposalCard'
import { openBotGoals } from '../bots/goals/bot-goal-actions'
import { useBotGoals, useNamedProposals } from '../bots/goals/use-bot-goals'
import { NativeChatEventRow } from './messages/events/NativeChatEventRow'
import { GOAL_CARD_HEADING_CLASS, GOAL_CARD_SCALE_CLASS } from './native-chat-goal-card-type'

type ProposalRef = GoalUrgentCard['proposal']

export function NativeChatGoalDigestCard({
  card,
  timestamp,
  fallback
}: {
  card: GoalDigestCard
  timestamp: number | null
  fallback: string
}): React.JSX.Element {
  const t = useTranslate()
  const bot = useBots().find((entry) => entry.id === card.botId)
  if (!bot) {
    return <GoalLine timestamp={timestamp}>{fallback}</GoalLine>
  }
  return (
    <GoalProposals
      bot={bot}
      heading={t('bots.goals.card.digest', 'From your goals')}
      refs={card.proposals}
    >
      {card.handledCount > 0 ? (
        <p className="py-2.5 text-xs leading-[max(18px,1.5em)] text-muted-foreground last:pb-0 [overflow-wrap:anywhere]">
          {t('bots.goals.card.handled', 'Handled without asking ({{count}}): {{what}}', {
            count: card.handledCount,
            what: card.handled.join('; ')
          })}
        </p>
      ) : null}
    </GoalProposals>
  )
}

export function NativeChatGoalUrgentCard({
  card,
  timestamp,
  fallback
}: {
  card: GoalUrgentCard
  timestamp: number | null
  fallback: string
}): React.JSX.Element {
  const t = useTranslate()
  const bot = useBots().find((entry) => entry.id === card.botId)
  return bot ? (
    <GoalProposals
      bot={bot}
      heading={t('bots.goals.card.urgent', 'From your goals, sooner than the digest')}
      refs={[card.proposal]}
    />
  ) : (
    <GoalLine timestamp={timestamp}>{fallback}</GoalLine>
  )
}

function GoalLine({
  timestamp,
  children
}: {
  timestamp: number | null
  children: string
}): React.JSX.Element {
  return (
    <NativeChatEventRow icon={<Goal className="size-3.5" aria-hidden />} timestamp={timestamp}>
      {children}
    </NativeChatEventRow>
  )
}

function GoalProposals({
  bot,
  heading,
  refs,
  children
}: {
  bot: Bot
  heading: string
  refs: readonly ProposalRef[]
  children?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const now = useNow(60_000)
  const read = useNamedProposals(
    bot,
    refs.map(({ id }) => id)
  )
  const { goals } = useBotGoals(bot)
  return (
    <div
      role="group"
      aria-label={heading}
      data-goal-proposals=""
      className={cn(
        'mx-[calc(-1*var(--chat-card-bleed,0px))] min-w-0 rounded-xl bg-card px-[var(--chat-card-bleed,15px)] pt-2 pb-3 text-sm text-card-foreground',
        '[--card:color-mix(in_srgb,var(--chat-source-foreground)_2.5%,var(--chat-canvas))] dark:[--card:color-mix(in_srgb,var(--chat-source-foreground)_3%,var(--chat-canvas))]',
        // The light hover fill is made for white; on this grey it would hardly show.
        'not-dark:[--accent:color-mix(in_srgb,var(--chat-source-foreground)_7%,var(--chat-canvas))]',
        GOAL_CARD_SCALE_CLASS
      )}
    >
      <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2">
        <div className={cn(GOAL_CARD_HEADING_CLASS, 'min-w-0 flex-1 [overflow-wrap:anywhere]')}>
          {heading}
        </div>
        {/* Only its owner can read them, so a teammate reading along gets no way in. */}
        {read ? (
          // Out by its own padding, so its words end on the text's edge, but never past the surface:
          // a group chat clips there, so its focus ring is drawn inside too.
          <Button
            variant="ghost-muted-inset"
            size="xs-answer"
            className="-mr-[min(calc(var(--spacing)*2),var(--chat-card-bleed,15px))]"
            onClick={() => openBotGoals(bot.id)}
          >
            {t('bots.goals.card.open', 'Open goals')}
          </Button>
        ) : null}
      </div>
      <div className="mt-1 divide-y divide-border">
        {refs.map(({ id, title }) => {
          const proposal = read?.find((entry) => entry.id === id)
          return proposal ? (
            <BotProposalCard
              key={id}
              bot={bot}
              proposal={proposal}
              autonomy={goals?.goals.find((goal) => goal.id === proposal.goalId)?.autonomy ?? null}
              now={now}
            />
          ) : (
            // Until it is read, or once its host no longer keeps it.
            <p
              key={id}
              className="py-2.5 text-sm leading-[max(18px,1.44em)] font-medium first:pt-0 last:pb-0 [overflow-wrap:anywhere]"
            >
              {title}
            </p>
          )
        })}
        {children}
      </div>
    </div>
  )
}
