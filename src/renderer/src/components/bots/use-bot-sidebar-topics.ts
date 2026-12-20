import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Bot } from '../../../../shared/bot-types'
import { emptyChatTopics } from '../../../../shared/bots/bot-chat-topics'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { isOrdinaryBotChat } from '../../../../shared/bots/bot-sidebar-chat-groups'
import {
  botChatGroupArchiveView,
  botChatGroupPlacer
} from '../../../../shared/bots/bot-chat-group-archive'
import { editTopicsResult, useChatTopicsRead, type ChatFilter } from './use-chat-topics'
import { matchesBotChatSession } from './open-bot-row-from-sidebar'

const EMPTY = emptyChatTopics()

type CollapseEdit = { collapsed: boolean; revision?: number }

export function useBotSidebarTopics(
  bot: Bot | null,
  listedChats: readonly BotChatTreeChat[],
  chatsReady: boolean
) {
  const read = useChatTopicsRead(bot)
  const [filter, setFilter] = useState<ChatFilter>('all')
  const [ungroupedClosed, setUngroupedClosed] = useState(false)
  const pendingChat = useRef<BotChatTreeChat | null>(null)
  const [edits, setEdits] = useState<ReadonlyMap<string, CollapseEdit>>(new Map())
  const writes = useRef(new Map<string, Promise<void>>())

  const data = useMemo(() => {
    if (!read || !edits.size) {
      return read ?? EMPTY
    }
    return {
      ...read,
      groups: read.groups.map((group) => {
        const edit = edits.get(group.id)
        return edit && (edit.revision === undefined || read.revision < edit.revision)
          ? { ...group, collapsed: edit.collapsed }
          : group
      })
    }
  }, [read, edits])
  const place = useMemo(() => {
    const ordinaryIds = listedChats.filter(isOrdinaryBotChat).map((chat) => chat.chatId)
    const { archived } = botChatGroupArchiveView(data, ordinaryIds)
    return botChatGroupPlacer(data, archived)
  }, [data, listedChats])

  const setGroupCollapsed = (id: string, collapsed: boolean): void => {
    if (!bot) {
      return
    }
    const edit: CollapseEdit = { collapsed }
    setEdits((previous) => new Map(previous).set(id, edit))
    const write = (writes.current.get(id) ?? Promise.resolve()).then(async () => {
      const result = await editTopicsResult(bot, { action: 'collapse', id, collapsed })
      setEdits((previous) => {
        if (previous.get(id) !== edit) {
          return previous
        }
        const next = new Map(previous)
        if (result) {
          next.set(id, { collapsed, revision: result.revision })
        } else {
          next.delete(id)
        }
        return next
      })
    })
    writes.current.set(id, write)
    void write.then(() => {
      if (writes.current.get(id) === write) {
        writes.current.delete(id)
      }
    })
  }

  const expandContainingGroup = (chat: BotChatTreeChat): void => {
    const id = place(chat.chatId)
    if (id === null) {
      setUngroupedClosed(false)
    } else if (data.groups.some((group) => group.id === id && group.collapsed)) {
      setGroupCollapsed(id, false)
    }
  }

  const expandChat = (chat: BotChatTreeChat): void => {
    pendingChat.current = null
    if (!isOrdinaryBotChat(chat)) {
      return
    }
    const listed = listedChats.find((candidate) => matchesBotChatSession(candidate, chat.chatId))
    if (!read || (!listed && !chatsReady)) {
      pendingChat.current = chat
    } else if (data.viewMode === 'topic') {
      expandContainingGroup(listed ?? chat)
    }
  }

  const expandPendingChat = useEffectEvent(() => {
    if (pendingChat.current) {
      expandChat(pendingChat.current)
    }
  })
  useLayoutEffect(() => {
    if (read && chatsReady) {
      expandPendingChat()
    }
  }, [read, chatsReady])

  return {
    read,
    data,
    filter,
    setFilter,
    ungroupedClosed,
    toggleUngrouped: () => setUngroupedClosed((closed) => !closed),
    expandUngrouped: () => setUngroupedClosed(false),
    setGroupCollapsed,
    expandChat,
    place
  }
}
