// Items or Goals, under the bot's header. Goals carries no count, only the dot new suggestions use.
// Its hairline closes the pinned band, and its labels start on the panel's content edge (px-2 in every row).
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import { useTranslate } from '@/i18n/use-translate'
import { useBotUpNextUnseen } from '@/lib/bot-up-next-unseen'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGoalsSummary } from '../../../../../shared/bots/bot-goal-views'
import type { BotPanelView } from '../use-bot-panel-memory'
import { useUnseenProposal } from './use-bot-goals'
import { useGoalRollupRoute } from './use-goal-rollup-target'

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
  // One a briefing shows is new there, not here.
  const briefed = Boolean(useGoalRollupRoute(bot)?.target)
  const unseen = view !== 'goals' && (suggestions > 0 || (unseenProposal && !briefed))
  return (
    <div className="mx-2 mt-1 h-8.75 border-b border-foreground/[0.085]">
      <ToggleGroup
        type="single"
        variant="underline"
        density="compact"
        value={view}
        onValueChange={(next) => {
          // A press on the one that is on clears a single-choice group; it stays on here.
          if (next === 'items' || next === 'goals') {
            onView(next)
          }
        }}
        aria-label={t('bots.goals.switch', 'Show items or goals')}
        data-bot-panel-view={view}
      >
        <ToggleGroupItem value="items">
          <WeightStableLabel weight={500}>{t('bots.goals.items', 'Items')}</WeightStableLabel>
        </ToggleGroupItem>
        <ToggleGroupItem value="goals">
          <WeightStableLabel weight={500}>{t('bots.goals.title', 'Goals')}</WeightStableLabel>
          {unseen ? (
            <>
              {/* Beside the label rather than in its box, so nothing changes width as the dot comes and goes. */}
              <span
                aria-hidden
                className="absolute left-full ml-1.5 size-1.25 rounded-full bg-foreground"
              />
              <span className="sr-only">{t('bots.goals.new', 'New')}</span>
            </>
          ) : null}
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}
