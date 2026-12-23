import type { Bot } from '../../../../shared/bot-types'
import type { ChatTaskHandoff } from '../../../../shared/bots/bot-chat-task-handoff'
import type { BotChatTreeRead } from '../../../../shared/bots/bot-chat-tree'
import { chatTreeRead } from './use-bot-chat-tree'
import { useBotHostRead } from './use-bot-host-read'
import { useHandoffPeerRereads } from './use-handoff-peer-rereads'

export type BotTaskHandoffs = ReadonlyMap<string, readonly ChatTaskHandoff[]>

const NONE: BotTaskHandoffs = new Map()
const byRead = new WeakMap<BotChatTreeRead, BotTaskHandoffs>()

function handoffsOf(read: BotChatTreeRead): BotTaskHandoffs {
  let found = byRead.get(read)
  if (!found) {
    const entries = read.chats.flatMap((chat) =>
      (chat.tasks ?? []).flatMap((task) =>
        task.handoffs?.length ? [[task.uid, task.handoffs] as const] : []
      )
    )
    found = entries.length > 0 ? new Map(entries) : NONE
    byRead.set(read, found)
  }
  return found
}

/** The other bots' items by the uid of the bot's own item each is for; empty with no bot. */
export function useBotTaskHandoffs(bot: Bot | null): BotTaskHandoffs {
  const read = useBotHostRead(chatTreeRead, bot, undefined, undefined, false)
  useHandoffPeerRereads(chatTreeRead, bot, read?.chats)
  return read ? handoffsOf(read) : NONE
}
