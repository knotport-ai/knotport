// A goal the bot thinks it could take on, from what it has seen. It does nothing until its owner says yes.
import type { GoalSuggestedCard } from '../../../../shared/bots/bot-goal-cards'
import { NativeChatSuggestedGoal } from './NativeChatSuggestedGoal'
import { useTranslate } from '@/i18n/use-translate'

export function NativeChatGoalSuggestedCard({
  card,
  timestamp,
  fallback
}: {
  card: GoalSuggestedCard
  timestamp: number | null
  fallback: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <NativeChatSuggestedGoal
      card={card}
      timestamp={timestamp}
      fallback={fallback}
      heading={t('bots.goals.card.suggested', 'Suggested goal')}
      about={card.preview}
      accept={t('bots.goals.enable', 'Enable')}
    />
  )
}
