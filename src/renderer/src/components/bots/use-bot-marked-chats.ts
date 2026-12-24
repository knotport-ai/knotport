import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useMessageCounts } from '@/attention/unread/message-counts'
import { useListening } from '@/components/listening/listening-store'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { withBotChatArchives } from '../../../../shared/bots/bot-chat-archive'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { withBotChatUnreadMarks } from '../../../../shared/bots/bot-chat-unread-marks'
import { useBotChatArchives, useBotMuted } from './use-chat-topics'

const NOTHING_UNHEARD: Readonly<Record<string, number>> = {}

/** A bot's own chats with their archive dates and the number each row and every total count. */
export function useBotMarkedChats(bot: Bot | null, chats: BotChatTreeChat[]): BotChatTreeChat[] {
  const archives = useBotChatArchives(bot)
  const pinnedBotChatIds = useAppStore((s) => s.pinnedBotChatIds)
  const muted = useBotMuted(bot)
  const sharedSessions = useMessageCounts((s) => s.sharedSessions)
  const unheard = useListening(
    useShallow((s) =>
      bot?.hostId === 'local'
        ? Object.fromEntries(
            Object.values(s.threads).flatMap((thread) =>
              thread.session.bot.id === bot.id && thread.unread > 0
                ? [[thread.session.id, thread.unread]]
                : []
            )
          )
        : NOTHING_UNHEARD
    )
  )
  return useMemo(
    () =>
      withBotChatUnreadMarks(
        archives ? withBotChatArchives(chats, archives, new Set(pinnedBotChatIds)) : chats,
        { muted, unheard, ...(bot?.hostId === 'local' ? { sharedSessions } : {}) }
      ),
    [chats, archives, pinnedBotChatIds, muted, unheard, sharedSessions, bot?.hostId]
  )
}
