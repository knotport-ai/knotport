// Items or Goals, under the bot's header, each with what waits for the owner there. A new suggestion,
// which waits for no answer, is a dot while Goals has no count.
// Its hairline closes the pinned band, and its labels start on the panel's content edge (px-2 in every row).
import {
  ToggleGroup,
  ToggleGroupItem,
  UNDERLINE_ITEM_COUNT_CLASS
} from '@/components/ui/toggle-group'
import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import { useTranslate } from '@/i18n/use-translate'
import { useBotUpNextUnseen } from '@/lib/bot-up-next-unseen'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGoalsSummary } from '../../../../../shared/bots/bot-goal-views'
import { unreadMessageLabel } from '../../../../../shared/notifications/unread-messages'
import type { BotPanelView } from '../use-bot-panel-memory'
import { useUnseenProposal } from './use-bot-goals'
import { useGoalRollupRoute } from './use-goal-rollup-target'

/** What waits in a view: a plain number, in the label's colour while some of it is new. */
function ViewCount({
  count,
  label,
  fresh = false
}: {
  count: number
  /** What the number is of, read out in its place. */
  label: string
  fresh?: boolean
}): React.JSX.Element | null {
  return count > 0 ? (
    <>
      <span aria-hidden className={cn(UNDERLINE_ITEM_COUNT_CLASS, fresh && 'text-foreground')}>
        {unreadMessageLabel(count)}
      </span>
      <span className="sr-only">{label}</span>
    </>
  ) : null
}

export function BotPanelViewSwitcher({
  bot,
  view,
  onView,
  needsYou,
  waiting,
  summary
}: {
  bot: Bot
  view: BotPanelView
  onView: (view: BotPanelView) => void
  /** The bot's Needs you count, which Items answers. */
  needsYou: number
  /** Its proposals waiting for the owner, which Goals answers. */
  waiting: number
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
          <ViewCount
            count={needsYou}
            label={t('bots.connectors.needYou', '{{count}} need you', {
              count: needsYou,
              defaultValue_one: '{{count}} needs you'
            })}
          />
        </ToggleGroupItem>
        <ToggleGroupItem value="goals">
          <WeightStableLabel weight={500}>{t('bots.goals.title', 'Goals')}</WeightStableLabel>
          <ViewCount
            count={waiting}
            label={t('bots.goals.waitingCount', '{{count}} proposals waiting', {
              count: waiting,
              defaultValue_one: '{{count}} proposal waiting'
            })}
            fresh={unseen}
          />
          {unseen ? (
            <>
              {/* Beside the label rather than in its box, so nothing changes width as the dot comes and goes. */}
              {waiting > 0 ? null : (
                <span
                  aria-hidden
                  className="absolute left-full ml-1.5 size-1.25 rounded-full bg-foreground"
                />
              )}
              <span className="sr-only">{t('bots.goals.new', 'New')}</span>
            </>
          ) : null}
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}
