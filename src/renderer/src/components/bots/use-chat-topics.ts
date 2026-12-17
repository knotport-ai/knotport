import { createContext, useContext } from 'react'
import { toast } from 'sonner'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { emptyChatTopics, type ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import type { ChatGroupEdit } from '../../../../shared/rpc-contract/bot-chat-topic-params'
import { createBotHostRead, useBotHostRead } from './use-bot-host-read'
import { botChatCacheGuard } from './bot-chat-cache-guard'
import { botErrorMessage } from './bot-presentation'

const empty = emptyChatTopics()
const topics = createBotHostRead<ChatTopics>(
  'bots.chats.group.list',
  (value: ChatTopics) => value,
  'Could not load chat groups',
  ['groups'],
  0,
  {
    discardOnError: botChatCacheGuard.discardOnError,
    watch: (invalidate) =>
      botChatCacheGuard.watch((drop, refresh) => invalidate((key) => drop(key, null), refresh))
  }
)

export function useChatTopics(bot: Bot | null): ChatTopics {
  return useBotHostRead(topics, bot, undefined, undefined, false) ?? empty
}

export async function editTopics(bot: Bot, change: ChatGroupEdit): Promise<boolean> {
  try {
    await callBotRpc(bot, 'bots.chats.group.write', { botId: bot.id, manual: true, change })
    topics.request(bot)
    return true
  } catch (error) {
    toast.error(botErrorMessage(error))
    return false
  }
}

export type ChatFilter = 'all' | 'attention' | 'unread' | 'pinned'
export const TopicContext = createContext<{
  data: ChatTopics
  filter: ChatFilter
  setFilter: (value: ChatFilter) => void
}>({ data: empty, filter: 'all', setFilter: () => {} })
export const useSidebarTopics = () => useContext(TopicContext)
