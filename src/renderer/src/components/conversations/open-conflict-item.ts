import { openBotHome, readBots } from '@/lib/bot-catalog'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { ConsensusNeedsYou } from '../../../../shared/collab/consensus-types'
import { openBotItem } from '../bots/items/bot-item-open'

/** Shows a conflict's decision item on the page of the bot that holds it, which this chat may not list. */
export function openConflictItemOnBotPage({ botId, itemUid }: ConsensusNeedsYou): void {
  const bot = readBots().find(
    ({ id, hostId }) => id === botId && hostId === LOCAL_EXECUTION_HOST_ID
  )
  if (bot && openBotHome(bot)) {
    openBotItem(bot, itemUid)
  }
}
