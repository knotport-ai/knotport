import { createContext, useContext, useMemo } from 'react'
import { toast } from 'sonner'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { emptyChatTopics, type ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { readBotChatArchives, type BotChatArchives } from '../../../../shared/bots/bot-chat-archive'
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

export function useChatTopicsRead(bot: Bot | null): ChatTopics | null {
  return useBotHostRead(topics, bot, undefined, undefined, false)
}

export function useChatTopics(bot: Bot | null): ChatTopics {
  return useChatTopicsRead(bot) ?? empty
}

/** The viewer's chat archive on the bot's host; null until read, and from an older host, which keeps
 *  none (its chats then all list as before). */
export function useBotChatArchives(bot: Bot | null): BotChatArchives | null {
  const read = useBotHostRead(topics, bot, undefined, undefined, false)
  return useMemo(() => (read ? readBotChatArchives(read) : null), [read])
}

/** Whether the viewer muted this bot, on any of their devices. */
export function useBotMuted(bot: Bot | null): boolean {
  return useChatTopicsRead(bot)?.muted === true
}

/** Re-reads the bot's chat groups and archive, as a write's own notice also does. */
export function rereadChatTopics(bot: Bot): void {
  topics.request(bot)
}

export async function editTopics(bot: Bot, change: ChatGroupEdit): Promise<boolean> {
  return (await editTopicsResult(bot, change)) !== null
}

/** A write's answer (null when it failed, which a toast says unless `quiet`), then a re-read. */
export async function editTopicsResult<T = ChatTopics>(
  bot: Bot,
  change: ChatGroupEdit,
  options: { quiet?: boolean } = {}
): Promise<T | null> {
  try {
    const result = await callBotRpc<T>(bot, 'bots.chats.group.write', {
      botId: bot.id,
      manual: true,
      change
    })
    topics.request(bot)
    return result
  } catch (error) {
    if (options.quiet) {
      console.error('Failed to write chat groups:', error)
    } else {
      toast.error(botErrorMessage(error))
    }
    return null
  }
}

export type ChatFilter = 'all' | 'attention' | 'unread' | 'pinned'
export const TopicContext = createContext<{
  data: ChatTopics
  filter: ChatFilter
  setFilter: (value: ChatFilter) => void
  ungroupedClosed?: boolean
  toggleUngrouped?: () => void
  expandUngrouped?: () => void
  setGroupCollapsed?: (id: string, collapsed: boolean) => void
}>({ data: empty, filter: 'all', setFilter: () => {} })
export const useSidebarTopics = () => useContext(TopicContext)
