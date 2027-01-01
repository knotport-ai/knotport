import { createConversationClickQueue } from './conversation-click-queue'
import { chatTurnOf } from './owner-asked'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { getChatClientStore } from '@/components/people/chat-client-store'
import { appPeopleSource } from '@/components/people/people-source'
import { contactDisplayName, type PeopleSnapshot } from '@/components/people/people-view-model'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import {
  isBotInviteRequestMessage,
  type ChatSnapshot,
  type ConversationId,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import type {
  ConversationNoticeTarget,
  NotificationDispatchRequest
} from '../../../../shared/notifications/notification-settings-types'
import { RecentAsks } from '../../../../shared/attention/owner-asked'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { isKnotportWindowForegroundFocused } from '../knotport-window-foreground-focus'
import { isWorktreeNotificationDeliveryMuted } from '../worktree-notification-mute'
import {
  deliverAgentAttentionNotification,
  type AgentAttentionNotificationSound
} from '../agent-attention-notification-delivery'
import {
  extractMessageThreadId,
  isDiscussionTurn
} from '../../../../shared/conversations/message-thread'
import { translate } from '@/i18n/i18n'

export function openConversationNotice(
  target: ConversationNoticeTarget,
  chat: ChatSnapshot,
  state: Pick<AppState, 'openContactChat' | 'openGroupChat' | 'selectConversationThread'>
): boolean {
  if (chat.status !== 'ready' || chat.accountId !== target.accountId) {
    return false
  }
  const { accountId, conversationId, threadId } = target
  const group = chat.groups?.some((g) => g.id === conversationId)
  const peer = Object.values(chat.conversationsByPeer).find((c) => c?.id === conversationId)
  if (!group && !peer) {
    return false
  }
  if (threadId) {
    state.selectConversationThread(
      {
        kind: peer ? 'people' : 'group',
        accountId,
        originId: peer?.peerAccountId ?? conversationId,
        conversationId
      },
      threadId
    )
  } else if (peer) {
    state.openContactChat({ accountId, personId: peer.peerAccountId })
  } else {
    state.openGroupChat({ accountId, conversationId })
  }
  return true
}

type Viewer = Pick<
  AppState,
  | 'activeView'
  | 'activeContactChat'
  | 'activeGroupChat'
  | 'activeConversationThreadByKey'
  | 'activeAssociatedTabByConversation'
  | 'notificationsMutedByWorktree'
>

/** What a chat alerts with when several messages come at once: the last of them. An answer the owner waits
 *  for that came before it keeps its own words, for when that last one is kept back. */
export type ConversationNotice = NotificationDispatchRequest & {
  answer?: NotificationDispatchRequest
}

/** One alert for the chat. Only a last message that waits for the morning leaves the answer to be told. */
export function deliverConversationNotice(
  { answer, ...last }: ConversationNotice,
  sound: AgentAttentionNotificationSound
): void {
  deliverAgentAttentionNotification(last, sound, (result) => {
    if (answer && result?.reason === 'held') {
      deliverAgentAttentionNotification(answer, sound)
    }
  })
}

// Only committed sync messages can interrupt the user. Snapshot-only events include
// account activation, SQLite hydration, bootstrap, history paging and read receipts.
export function createConversationNotices(
  /** What is at hand of a chat, for answers to what was asked before this window opened. */
  known: (conversationId: ConversationId) => readonly MessageView[] = () => []
) {
  let account: string | null = null
  let asks: RecentAsks | null = null
  const seen = new Map<string, number>()
  return (
    chat: ChatSnapshot,
    people: PeopleSnapshot,
    viewer: Viewer,
    focused: boolean,
    applied: readonly MessageView[] = []
  ): ConversationNotice[] => {
    if (chat.status !== 'ready') {
      return []
    }
    const { accountId } = chat
    if (accountId !== account) {
      seen.clear()
      account = accountId
      asks = new RecentAsks(accountId)
    }
    asks?.note(applied.map(chatTurnOf))
    const byConversation = new Map<string, Map<number, MessageView>>()
    for (const message of applied) {
      if (!message.serverSeq) {
        continue
      }
      const batch = byConversation.get(message.conversationId) ?? new Map<number, MessageView>()
      batch.set(message.serverSeq, message)
      byConversation.set(message.conversationId, batch)
    }
    const notices = new Map<string, ConversationNotice>()
    for (const conv of [...Object.values(chat.conversationsByPeer), ...(chat.groups ?? [])]) {
      if (!conv) {
        continue
      }
      const high = Math.max(seen.get(conv.id) ?? 0, conv.readSequence)
      const messages = byConversation.get(conv.id)
      let latest = high
      if (!messages) {
        // A silent cached snapshot also establishes the replay boundary.
        seen.set(conv.id, Math.max(high, conv.lastMessage?.serverSeq ?? 0))
        continue
      }
      for (const [sequence, message] of [...messages].sort(([a], [b]) => a - b)) {
        latest = Math.max(latest, sequence)
        if (
          sequence <= high ||
          message.deletedAt ||
          !conv.unreadCount ||
          message.senderKind === 'system' ||
          message.kind === 'event' ||
          isBotInviteRequestMessage(message) ||
          isDiscussionTurn(message) ||
          (message.senderId === accountId && message.senderKind !== 'bot') ||
          (conv.mutedUntil && Date.parse(conv.mutedUntil) > Date.now())
        ) {
          continue
        }
        const direct = 'peerAccountId' in conv
        const active = direct
          ? viewer.activeView === 'contact-chat' &&
            viewer.activeContactChat?.accountId === accountId &&
            viewer.activeContactChat.personId === conv.peerAccountId
          : viewer.activeView === 'group-chat' &&
            viewer.activeGroupChat?.accountId === accountId &&
            viewer.activeGroupChat.conversationId === conv.id
        const origin = conversationOriginKey({
          kind: direct ? 'people' : 'group',
          accountId,
          originId: direct ? conv.peerAccountId : conv.id
        })
        const threadId = extractMessageThreadId(message.metadata)
        if (
          active &&
          focused &&
          !viewer.activeAssociatedTabByConversation[origin] &&
          (viewer.activeConversationThreadByKey[origin] ?? null) === threadId
        ) {
          continue
        }
        if (
          !direct &&
          conv.folderWorkspaceId &&
          isWorktreeNotificationDeliveryMuted(viewer, folderWorkspaceKey(conv.folderWorkspaceId))
        ) {
          continue
        }
        const contact =
          people.kind === 'ready' && people.accountId === accountId
            ? people.contacts.find((c) => c.id === (direct ? conv.peerAccountId : message.senderId))
            : undefined
        const author =
          message.senderKind === 'bot'
            ? conv.botMembers?.find((b) => b.botId === message.senderBotId)?.displayName
            : contact
              ? contactDisplayName(contact)
              : direct
                ? undefined
                : conv.members.find((m) => m.accountId === message.senderId)?.displayName
        const title = direct
          ? (author ?? translate('notifications.message', 'New message'))
          : author
            ? `${author} · ${conv.title}`
            : conv.title
        const body = formatPlainTextPreview(message.body).replace(/\s+/g, ' ').trim()
        const preview =
          Array.from(body).slice(0, 140).join('') ||
          translate('notifications.attachment', 'Sent an attachment')
        const key = ['conversation', accountId, conv.id, sequence].join(':')
        asks?.note(known(conv.id).map(chatTurnOf))
        const ownerAsked = asks?.answers(chatTurnOf(message))
        const before = notices.get(conv.id)
        const answer = before?.ownerAsked ? before : before?.answer
        notices.set(conv.id, {
          source: 'conversation',
          notificationId: key,
          attentionKey: key,
          notificationSourceId: 'local',
          ...(ownerAsked ? { ownerAsked } : answer ? { answer } : {}),
          conversation: {
            target: { accountId, conversationId: conv.id, ...(threadId ? { threadId } : {}) },
            title,
            preview
          }
        })
      }
      seen.set(conv.id, latest)
    }
    return [...notices.values()]
  }
}

export function useConversationNotifications(): void {
  useEffect(() => {
    const api = window.api.notifications
    if (!api?.onConversationOpen) {
      return
    }
    const store = getChatClientStore()
    const people = appPeopleSource()
    const collect = createConversationNotices((id) => [
      ...(store.getCachedHistory(id)?.messages ?? []),
      ...(store.getCachedGroupHistory(id)?.messages ?? [])
    ])
    const queue = createConversationClickQueue(
      store.getSnapshot,
      people.getSnapshot,
      (target, chat) => openConversationNotice(target, chat, useAppStore.getState()),
      () => {
        toast(
          translate(
            'notifications.switchAccount',
            'Sign in with the original account to open this conversation.'
          ),
          {
            id: 'conversation-original-account',
            action: {
              label: translate('notifications.accounts', 'Accounts'),
              onClick: () => {
                const state = useAppStore.getState()
                state.openSettingsTarget({ pane: 'knotport-account', repoId: null })
                state.openSettingsPage()
              }
            }
          }
        )
      }
    )
    const stopChat = store.subscribe(queue.check)
    const stopPeople = people.subscribe(queue.check)
    collect(store.getSnapshot(), people.getSnapshot(), useAppStore.getState(), false)
    const stopSync = store.api?.onChanged(({ snapshot, pushedMessages }) => {
      const state = useAppStore.getState()
      const requests = collect(
        snapshot,
        people.getSnapshot(),
        state,
        isKnotportWindowForegroundFocused(),
        pushedMessages?.filter((message) => !message.editedAt)
      )
      const settings = state.settings?.notifications
      if (settings?.enabled) {
        for (const request of requests) {
          deliverConversationNotice(request, settings)
        }
      }
    })
    const stopOpening = api.onConversationOpen(queue.enqueue)
    return () => {
      stopChat()
      stopPeople()
      stopSync?.()
      stopOpening()
    }
  }, [])
}
