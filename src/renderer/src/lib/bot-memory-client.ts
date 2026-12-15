import type { BotMemoryHistoryView } from '../../../shared/bots/bot-memory-history'
import { callBotRpc, type BotRef } from './bot-hosts'

/** Takes a fact out of the bot's MEMORY.md on its host, so no turn end puts it back. */
export async function forgetBotMemory(bot: BotRef, fact: string): Promise<void> {
  await callBotRpc(bot, 'bots.memory.forget', { botId: bot.id, fact })
}

/** A new fact in the bot's MEMORY.md, or `fact` (its words as shown) reworded. */
export function editBotMemory(
  bot: BotRef,
  text: string,
  fact?: string
): Promise<{ alreadyInMemory?: boolean }> {
  return callBotRpc(bot, 'bots.memory.edit', { botId: bot.id, text, ...(fact ? { fact } : {}) })
}

/** The changes to the bot's MEMORY.md, newest first. */
export async function readBotMemoryHistory(bot: BotRef): Promise<BotMemoryHistoryView[]> {
  const { rows } = await callBotRpc<{ rows: BotMemoryHistoryView[] }>(bot, 'bots.memory.history', {
    botId: bot.id
  })
  return rows
}

/** Undoes one change; false when the file no longer had anything of it to undo. */
export const undoBotMemoryChange = (bot: BotRef, id: string): Promise<boolean> =>
  callBotRpc<{ undone: boolean }>(bot, 'bots.memory.undo', { botId: bot.id, id }).then(
    ({ undone }) => undone
  )
