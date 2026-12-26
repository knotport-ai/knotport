// What a bot hears when it leaves an item Waiting with nothing set to wake it: Knotport's own check-back
// is the only thing that will, and the waits that would wake it sooner.
import type { BotItem } from '../../shared/bots/bot-items'
import type { BotItemWriteAdvice } from '../../shared/bots/bot-item-write-advice'
import { botItemMovesOnItsOwn } from '../../shared/bots/bot-item-wake'
import { BOT_KNOTPORT_CLI } from './bot-knotport-cli'

/** How long after a wait with nothing to wake it Knotport first checks back. */
export const BOT_ITEM_FIRST_CHECK_BACK_HOURS = 4

type WakeFacts = Pick<BotItem, 'number' | 'status' | 'links'>

/** The tip for a Waiting item nothing will wake; null once something will. */
export function botItemNoWakeAdvice(
  item: WakeFacts,
  botName: string | null
): BotItemWriteAdvice | null {
  if (item.status !== 'waiting' || botItemMovesOnItsOwn(item)) {
    return null
  }
  const n = item.number
  const bot = botName ? JSON.stringify(botName) : '<name>'
  return {
    codes: ['no_wake'],
    tip: `Nothing will wake you for item ${n}; Knotport checks back in ${BOT_ITEM_FIRST_CHECK_BACK_HOURS}h. To be woken when it moves: \`${BOT_KNOTPORT_CLI} automations watch-pr <owner/repo#n> --bot ${bot} --item ${n}\` for a pull request, or \`${BOT_KNOTPORT_CLI} automations create --bot ${bot} --item ${n} --once --by <time> [--on "<event>"] --prompt '...'\`. A background poll or --watch loop does not count.`
  }
}
