// The sender's own item behind a handoff that names none, so the work it starts stays under that item.
import { itemUidOfRequest } from '../../../../../../shared/bots/bot-item-note-runs'
import { chatOfMailbox } from '../../../../../bots/bot-chat-activity-reads'
import type { KnotportRuntimeService } from '../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { SendBotRequestArgs } from './bot-request-send'

function onlyOneOfChat(
  runtime: KnotportRuntimeService,
  db: OrchestrationDb,
  sessionId: string,
  open: readonly { uid: string; chatId: string }[]
): string | null {
  const items = runtime.botItems
  const chatOf = chatOfMailbox(db, (id) => items.chatRootOf(id))
  const chatId = items.chatRootOf(sessionId)
  const own = open.filter((item) => chatOf(item.chatId) === chatId)
  return own.length === 1 ? own[0]!.uid : null
}

/** The only item a bot's own chat has open; null when there is none, or several to choose from. */
export async function onlyOpenItemOfChat(
  runtime: KnotportRuntimeService,
  db: OrchestrationDb,
  botId: string,
  sessionId: string
): Promise<string | null> {
  const open = await runtime.botItems.store().chatActivityItems(botId, Date.now())
  return onlyOneOfChat(runtime, db, sessionId, open)
}

/** The item whose mail the sending turn answers, else the only one its chat has open; null when
 *  neither says which. Never stops the send. */
export async function sendersOpenItem(
  runtime: KnotportRuntimeService,
  db: OrchestrationDb,
  {
    acting,
    receiving,
    pairedSender,
    teammate
  }: Pick<SendBotRequestArgs, 'acting' | 'receiving' | 'pairedSender' | 'teammate'>
): Promise<string | null> {
  const { bot, sessionId } = acting
  if (!bot || !sessionId || acting.worker || pairedSender || teammate) {
    return null
  }
  if (bot.id === receiving.bot.id) {
    return null
  }
  try {
    const items = runtime.botItems
    const open = await items.store().chatActivityItems(bot.id, Date.now())
    const { requestIds } = acting.turn
    const asked = requestIds.length === 1 ? itemUidOfRequest(requestIds[0]!) : null
    if (asked && open.some((item) => item.uid === asked)) {
      return asked
    }
    return onlyOneOfChat(runtime, db, sessionId, open)
  } catch {
    console.warn('[bots] could not read which item a handoff comes from')
    return null
  }
}
