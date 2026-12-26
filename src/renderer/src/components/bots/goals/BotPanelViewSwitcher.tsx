// Items or Goals, under the bot's header. Goals carries no count, only the dot new suggestions use.
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/i18n/use-translate'
import { useBotUpNextUnseen } from '@/lib/bot-up-next-unseen'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGoalsSummary } from '../../../../../shared/bots/bot-goal-views'
import type { BotPanelView } from '../use-bot-panel-memory'
import { useUnseenProposal } from './use-bot-goals'

export function BotPanelViewSwitcher({
  bot,
  view,
  onView,
  summary
}: {
  bot: Bot
  view: BotPanelView
  onView: (view: BotPanelView) => void
  summary: BotGoalsSummary | undefined
}): React.JSX.Element {
  const t = useTranslate()
  const suggestions = useBotUpNextUnseen(bot)
  const unseenProposal = useUnseenProposal(bot.id, summary)
  const unseen = view !== 'goals' && (suggestions > 0 || unseenProposal)
  return (
    <ToggleGroup
      type="single"
      variant="segmented-pill"
      density="compact"
      thumb="soft"
      size="xs"
      value={view}
      onValueChange={(next) => {
        // A press on the one that is on clears a single-choice group; it stays on here.
        if (next === 'items' || next === 'goals') {
          onView(next)
        }
      }}
      aria-label={t('bots.goals.switch', 'Show items or goals')}
      className="mt-2 ml-2"
      data-bot-panel-view={view}
    >
      <ToggleGroupItem value="items">{t('bots.goals.items', 'Items')}</ToggleGroupItem>
      <ToggleGroupItem value="goals">
        {t('bots.goals.title', 'Goals')}
        {unseen ? (
          <>
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-foreground" />
            <span className="sr-only">{t('bots.goals.new', 'New')}</span>
          </>
        ) : null}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
