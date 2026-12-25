// From a finished item to a goal: its owner asks the bot, in Home, to keep watching for the same thing.
import { Repeat } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { BOTS_GOALS_RUNTIME_CAPABILITY } from '../../../../../shared/bot-runtime-capabilities'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { isSharedBotHost } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { botHostTakes } from '../bot-host-capability'
import { makeItemOngoingGoal } from '../goals/bot-goal-actions'

/** Goals are the owner's: not for a teammate's view, people's items or a host without goals. */
export function canMakeOngoingGoal(bot: Bot, item: Pick<BotItem, 'status'>): boolean {
  return (
    item.status === 'done' &&
    !('itemsPeopleScope' in bot && bot.itemsPeopleScope) &&
    !isSharedBotHost(bot.hostId) &&
    botHostTakes(bot, BOTS_GOALS_RUNTIME_CAPABILITY)
  )
}

export function BotItemOngoingGoalButton({
  bot,
  item
}: {
  bot: Bot
  item: BotItem
}): React.JSX.Element | null {
  const t = useTranslate()
  return canMakeOngoingGoal(bot, item) ? (
    <Button
      variant="secondary-pill"
      size="xs"
      className="self-start"
      onClick={() => void makeItemOngoingGoal(bot, item)}
    >
      <Repeat className="size-3" />
      {t('bots.goals.fromItem', 'Make this an ongoing goal')}
    </Button>
  ) : null
}

/** The same on a closed row, shown on hover or focus like an open row's actions. */
export function BotItemOngoingGoalRowAction({
  bot,
  item,
  tabbable
}: {
  bot: Bot
  item: BotItem
  tabbable: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('bots.goals.fromItem', 'Make this an ongoing goal')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost-on-accent"
          size="icon-xs"
          aria-label={label}
          tabIndex={tabbable ? undefined : -1}
          onClick={() => void makeItemOngoingGoal(bot, item)}
        >
          <Repeat className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
