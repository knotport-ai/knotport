import { countBotReplies } from '../../../../shared/bots/bot-unread-replies'
import { useConversationNotifications } from './conversation-notifications'
import { useLayoutEffect, useMemo } from 'react'
import { useBotHomeWorkspaces, useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useAppStore } from '@/store'
import { usePeople } from '@/components/people/use-people'
import { useChatStoreSelection } from '@/components/people/use-chat-store-selection'
import { useBotChatTree } from '@/components/bots/use-bot-chat-tree'
import { getHostKeyedBotSidebarEntries } from '@/components/bots/bot-sidebar-entry-keys'
import { useListening } from '@/components/listening/listening-store'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  conversationUnreadTotal,
  publishMessageCount,
  publishUnreadMessages
} from './message-counts'

/** A sidebar row's pill. */
function usePublishCount(key: string, count: number): void {
  useLayoutEffect(() => {
    publishMessageCount(key, count)
  }, [key, count])
  useLayoutEffect(() => () => publishMessageCount(key, 0), [key])
}

/** Unread conversations from one source, which the Dock and menu bar add to unread Activity. */
function usePublishMessages(source: string, count: number): void {
  useLayoutEffect(() => {
    publishUnreadMessages(source, count)
  }, [source, count])
  useLayoutEffect(() => () => publishUnreadMessages(source, 0), [source])
}

// Subscribe outside virtual rows so folding a section cannot drop its unread count.
function BotCount({
  bot,
  row,
  sharedSessions
}: {
  bot: Bot
  row: string
  sharedSessions: ReadonlySet<string>
}): null {
  const { chats, receipts } = useBotChatTree(bot)
  const unheard = useListening((s) =>
    bot.hostId === 'local'
      ? Object.values(s.threads).reduce(
          (sum, t) => sum + (t.session.bot.id === bot.id ? t.unread : 0),
          0
        )
      : 0
  )
  // A bot replying in a shared conversation is already counted by that conversation's cursor.
  const own = useMemo(
    () =>
      chats.filter(
        (chat) =>
          bot.hostId !== 'local' ||
          (!sharedSessions.has(chat.chatId) &&
            !sharedSessions.has(chat.liveSessionId ?? chat.chatId))
      ),
    [chats, sharedSessions, bot.hostId]
  )
  const count = useMemo(
    () => countBotReplies(bot.hostId, own, receipts ?? {}),
    [bot.hostId, own, receipts]
  )
  // A bot's own chats are conversations: its row's pill, and the Dock's count with them.
  usePublishCount(row, count + unheard)
  usePublishMessages(row, count + unheard)
  return null
}

function LegacyGroupCount({ group, row }: { group: BotGroup; row: string }): null {
  const panes = useMemo(
    () =>
      new Set(
        [group, ...(group.threads ?? [])].flatMap((room) =>
          room.members.map((member) => chatPaneKey(member.sessionId))
        )
      ),
    [group]
  )
  const count = useAppStore((s) => {
    let total = 0
    for (const key of panes) {
      if (s.unreadAgentCompletionPanes[key]) {
        total++
      }
    }
    return total
  })
  // Completed turns are Activity's finished turns, which the Dock already counts: a pill only, never a message.
  usePublishCount(row, count)
  return null
}

/**
 * Publishes each bot row's and legacy group row's unread count for the sidebar's pills, and the unread
 * conversations (DM and group cursors, bots' own chats) the Dock and menu bar add to unread Activity. The
 * rail's bell reads none of this: it counts unread Activity alone (`activity-unread-projection`).
 */
export function MessageUnreadSync(): React.JSX.Element {
  useConversationNotifications()
  const { snapshot } = usePeople()
  const contacts = useMemo(
    () => new Set(snapshot.kind === 'ready' ? snapshot.contacts.map((c) => c.id) : []),
    [snapshot]
  )
  const { total, groups, sessions } = useChatStoreSelection((chat) => ({
    total:
      chat.status === 'ready' && snapshot.kind === 'ready' && chat.accountId !== snapshot.accountId
        ? 0
        : conversationUnreadTotal(chat, contacts),
    sessions: chat.status === 'ready' ? chat.botSessionIdsByConversation : undefined,
    groups: chat.status === 'ready' ? chat.groups : undefined
  }))
  usePublishMessages('conversations', total)
  const bots = useBots()
  const legacy = useBotGroups()
  const sharedSessions = useMemo(() => {
    const ids = new Set<string>()
    for (const list of Object.values(sessions ?? {})) {
      for (const id of list ?? []) {
        ids.add(id)
      }
    }
    for (const group of legacy) {
      for (const room of [group, ...(group.threads ?? [])]) {
        for (const member of room.members) {
          ids.add(member.sessionId)
        }
      }
    }
    return ids
  }, [sessions, legacy])
  const homes = useBotHomeWorkspaces(bots, legacy)
  const entries = useMemo(() => {
    const migrated = new Set(groups?.map((g) => g.folderWorkspaceId))
    return getHostKeyedBotSidebarEntries(
      bots,
      legacy.filter((g) => !migrated.has(g.folderWorkspaceId)),
      homes
    )
  }, [bots, legacy, homes, groups])
  return (
    <>
      {entries.map((entry) =>
        entry.kind === 'bot' ? (
          <BotCount sharedSessions={sharedSessions} key={entry.id} row={entry.id} bot={entry.bot} />
        ) : (
          <LegacyGroupCount key={entry.id} row={entry.id} group={entry.group} />
        )
      )}
    </>
  )
}
