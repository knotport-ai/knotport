// A goal the owner asked for, or a change to one, waiting for their yes. Nothing runs before it.
import type { GoalConfirmCard } from '../../../../shared/bots/bot-goal-cards'
import { NativeChatSuggestedGoal } from './NativeChatSuggestedGoal'
import { useTranslate } from '@/i18n/use-translate'

export function NativeChatGoalConfirmCard({
  card,
  timestamp,
  fallback
}: {
  card: GoalConfirmCard
  timestamp: number | null
  fallback: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <NativeChatSuggestedGoal
      card={card}
      timestamp={timestamp}
      fallback={fallback}
      heading={
        card.change
          ? t('bots.goals.card.change', 'Change to a goal')
          : t('bots.goals.card.confirm', 'New goal')
      }
      about={null}
      accept={
        card.change
          ? t('bots.goals.applyChange', 'Apply')
          : t('bots.goals.card.start', 'Start goal')
      }
    />
  )
}
