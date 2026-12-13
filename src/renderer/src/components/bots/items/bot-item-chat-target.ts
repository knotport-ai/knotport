import type { Translate } from '@/i18n/use-translate'
import { sanitizeChatDisplayTitle } from '../../../../../shared/agent-status/presentation/internal-turn-xml'
import type { Bot } from '../../../../../shared/bot-types'
import {
  baseSharedBotSessionId,
  findBotGroupRoomOfSession,
  isBackgroundSharedBotSession,
  isBotGroupMemberSession,
  type BotGroup
} from '../../../../../shared/bots/bot-group'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { ChatSnapshot, ConversationId } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import { contactDisplayName, type PeopleSnapshot } from '../../people/people-view-model'

export type SharedConversationChatTarget =
  | {
      kind: 'contact-chat'
      accountId: AccountId
      personId: AccountId
      conversationId: ConversationId
      title: string | null
      sessionId: null
      isHome: false
      gone: false
    }
  | {
      kind: 'group-chat'
      accountId: AccountId
      conversationId: ConversationId
      title: string | null
      sessionId: null
      isHome: false
      gone: false
    }

export type BotItemChatTarget =
  | {
      kind: 'bot-session'
      sessionId: string | null
      isHome: boolean
      gone: boolean
      fallbackToHome?: true
    }
  | SharedConversationChatTarget

export type BotItemChatTargetContext = {
  startedIn?: string | null
  chatSnapshot?: ChatSnapshot | null
  peopleSnapshot?: PeopleSnapshot | null
  legacyBotGroups?: readonly BotGroup[] | null
}

function parseStartedIn(
  startedIn: string | null | undefined
): { kind: 'direct' | 'group'; conversationId: string } | null {
  if (!startedIn) {
    return null
  }
  const trimmed = startedIn.trim()
  if (trimmed.startsWith('dm:')) {
    const conversationId = trimmed.slice(3).trim()
    return conversationId ? { kind: 'direct', conversationId } : null
  }
  if (trimmed.startsWith('group:')) {
    const conversationId = trimmed.slice(6).trim()
    return conversationId ? { kind: 'group', conversationId } : null
  }
  return null
}

/** Resolves a People 1:1 DM or Unified Group conversation from a shared Bot session ID or `startedIn`. */
export function resolveSharedConversationForSession(
  sessionId: string,
  startedIn: string | null | undefined,
  chatSnapshot: ChatSnapshot | null | undefined,
  peopleSnapshot?: PeopleSnapshot | null
): SharedConversationChatTarget | null {
  if (!chatSnapshot || chatSnapshot.status !== 'ready') {
    return null
  }
  const parsedOrigin = parseStartedIn(startedIn)
  const baseSessionId = baseSharedBotSessionId(sessionId)
  const candidateIds = new Set<string>()
  if (parsedOrigin) {
    candidateIds.add(parsedOrigin.conversationId)
  }
  const boundMap = chatSnapshot.botSessionIdsByConversation
  if (boundMap) {
    for (const [conversationId, sessionIds] of Object.entries(boundMap)) {
      if (sessionIds?.includes(sessionId) || sessionIds?.includes(baseSessionId)) {
        candidateIds.add(conversationId)
      }
    }
  }
  if (isBotGroupMemberSession(baseSessionId)) {
    const suffix = baseSessionId.slice('bot-group-member-'.length).trim()
    if (suffix) {
      candidateIds.add(suffix)
    }
  }
  if (candidateIds.size === 0) {
    return null
  }

  const findDirect = () => {
    for (const conv of Object.values(chatSnapshot.conversationsByPeer)) {
      if (conv && candidateIds.has(conv.id)) {
        const contact =
          peopleSnapshot?.kind === 'ready'
            ? peopleSnapshot.contacts.find((entry) => entry.id === conv.peerAccountId)
            : undefined
        return {
          kind: 'contact-chat' as const,
          accountId: chatSnapshot.accountId,
          personId: conv.peerAccountId,
          conversationId: conv.id,
          title: contact ? sanitizeChatDisplayTitle(contactDisplayName(contact)) : null,
          sessionId: null,
          isHome: false as const,
          gone: false as const
        }
      }
    }
    return null
  }

  const findGroup = () => {
    for (const group of chatSnapshot.groups ?? []) {
      if (candidateIds.has(group.id)) {
        return {
          kind: 'group-chat' as const,
          accountId: chatSnapshot.accountId,
          conversationId: group.id,
          title: sanitizeChatDisplayTitle(group.title),
          sessionId: null,
          isHome: false as const,
          gone: false as const
        }
      }
    }
    return null
  }

  if (parsedOrigin?.kind === 'group') {
    return findGroup() ?? findDirect()
  }
  return findDirect() ?? findGroup()
}

/** Chat target an item's Chat link opens: People DM or Unified Group when originated there,
 *  legacy Bot Group room when present, Home Chat fallback when unopenable or deleted, else its own chat. */
export function botItemChatTarget(
  bot: Pick<Bot, 'chatSessionId'>,
  item: Pick<BotItem, 'chat'>,
  context?: BotItemChatTargetContext
): BotItemChatTarget {
  const startedIn = context?.startedIn ?? item.chat.startedIn ?? null
  const shared = resolveSharedConversationForSession(
    item.chat.id,
    startedIn,
    context?.chatSnapshot,
    context?.peopleSnapshot
  )
  if (shared) {
    return shared
  }

  if (isBackgroundSharedBotSession(item.chat.id)) {
    const legacyRoom =
      isBotGroupMemberSession(item.chat.id) && context?.legacyBotGroups
        ? findBotGroupRoomOfSession(context.legacyBotGroups, item.chat.id)
        : null
    if (legacyRoom && item.chat.gone !== true) {
      return {
        kind: 'bot-session',
        sessionId: item.chat.id,
        isHome: false,
        gone: false
      }
    }
    const homeSessionId = bot.chatSessionId ?? null
    return {
      kind: 'bot-session',
      sessionId: homeSessionId,
      isHome: false,
      gone: false,
      ...(homeSessionId ? { fallbackToHome: true as const } : {})
    }
  }

  const gone = item.chat.gone === true
  const sessionId = gone ? (bot.chatSessionId ?? null) : item.chat.id
  return {
    kind: 'bot-session',
    sessionId,
    isHome: item.chat.kind === 'home' || (gone && Boolean(bot.chatSessionId)),
    gone
  }
}

/** Human-readable label for an item's Chat row and header; strips raw internal turn XML. */
export function resolveBotItemChatTitle(
  item: Pick<BotItem, 'chat'>,
  target: BotItemChatTarget,
  t: Translate,
  startedIn?: string | null
): string {
  if (target.kind === 'bot-session' && target.isHome) {
    return t('bots.items.homeChat', 'Home Chat')
  }
  if ((target.kind === 'contact-chat' || target.kind === 'group-chat') && target.title) {
    return target.title
  }
  const cleanTitle = sanitizeChatDisplayTitle(item.chat.title)
  if (cleanTitle) {
    return cleanTitle
  }
  const origin = startedIn ?? item.chat.startedIn ?? null
  if (target.kind === 'contact-chat' || origin?.startsWith('dm:')) {
    return t('people.chat.directMessage', 'Direct message')
  }
  if (target.kind === 'group-chat' || origin?.startsWith('group:')) {
    return t('bots.groups.groupChat', 'Group chat')
  }
  if (target.kind === 'bot-session' && target.fallbackToHome) {
    return t('bots.items.homeChat', 'Home Chat')
  }
  return t('bots.items.chatFallback', 'Chat')
}
