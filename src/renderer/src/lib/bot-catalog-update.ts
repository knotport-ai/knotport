import type { Bot } from '../../../shared/bot-types'
import { applyBotUpdates, type BotUpdateParams } from '../../../shared/rpc-contract/bots-params'
import { publishBots as publish, readHostBots, stampBotHost } from './bot-catalog-snapshot'
import { beginBotHostUpdate } from './bot-host-refresh'
import { callBotRpc, type BotRef } from './bot-hosts'

/** Shown at once, so a second change made before the first lands builds on it. */
export async function updateBot(
  target: BotRef,
  updates: BotUpdateParams['updates'],
  homeChat?: BotUpdateParams['homeChat']
): Promise<Bot> {
  const { hostId } = target
  publish(
    readHostBots(hostId).map((entry) =>
      entry.id === target.id ? applyBotUpdates(entry, updates) : entry
    ),
    undefined,
    hostId
  )
  const endUpdate = beginBotHostUpdate(hostId)
  try {
    const { bot } = await callBotRpc<{ bot: Bot }>(target, 'bots.update', {
      botId: target.id,
      updates,
      ...(homeChat ? { homeChat } : {})
    })
    return stampBotHost(hostId, bot)
  } finally {
    await endUpdate()
  }
}
