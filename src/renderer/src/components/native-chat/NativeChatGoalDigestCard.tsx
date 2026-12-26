// What a bot's goals bring its owner: a digest at its set time, or one proposal that could not wait.
// Each proposal is answered here, in the panel or on its item, and reads the same in all three.
import { Goal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../../shared/bot-types'
import type { GoalDigestCard, GoalUrgentCard } from '../../../../shared/bots/bot-goal-cards'
import { BotProposalCard } from '../bots/goals/BotProposalCard'
import { openBotGoals } from '../bots/goals/bot-goal-actions'
import { useBotGoals, useNamedProposals } from '../bots/goals/use-bot-goals'
import { NativeChatEventRow } from './messages/events/NativeChatEventRow'
import { NativeChatCardFrame } from './NativeChatCardFrame'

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
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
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
    <NativeChatCardFrame
      connector
      label={heading}
      heading={heading}
      trailing={
        // Only its owner can read them, so a teammate reading along gets no way in.
        read ? (
          <Button variant="ghost" size="xs" onClick={() => openBotGoals(bot.id)}>
            {t('bots.goals.card.open', 'Open goals')}
          </Button>
        ) : undefined
      }
    >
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
          <p key={id} className="rounded-lg bg-foreground/4 px-3 py-2.5 text-sm leading-[18px]">
            {title}
          </p>
        )
      })}
      {children}
    </NativeChatCardFrame>
  )
}
