// Strict per-conversation scoping helpers for People 1:1 DMs and unified Group chats.
// Guarantees unrelated Bot items (Home Chat, dev, other chats/DMs/groups) never leak in.
import type { ConversationAssociatedTab } from '@/store/slices/ui/conversation-associated-tabs'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ConversationId } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'

const AGENT_SESSION_TAB_PREFIX = 'agent-session:'

export type ConversationTabScope = {
  originKind: 'people' | 'group'
  accountId: AccountId
  originId: string
  conversationId?: ConversationId | null
}

/** Keeps only associated tabs explicitly owned by this exact People DM or Group conversation. */
export function filterConversationAssociatedTabs(
  tabs: readonly ConversationAssociatedTab[],
  scope: ConversationTabScope
): ConversationAssociatedTab[] {
  return tabs.filter(
    (tab) =>
      tab.originKind === scope.originKind &&
      tab.accountId === scope.accountId &&
      tab.originId === scope.originId &&
      (!scope.conversationId || !tab.conversationId || tab.conversationId === scope.conversationId)
  )
}

/** Extracts the session ID behind an associated sub-chat or handoff tab, if any. */
export function associatedTabSessionId(
  tab: Pick<ConversationAssociatedTab, 'sessionId' | 'tabId'>
): string | null {
  const direct = tab.sessionId?.trim()
  if (direct) {
    return direct
  }
  if (tab.tabId?.startsWith(AGENT_SESSION_TAB_PREFIX)) {
    const derived = tab.tabId.slice(AGENT_SESSION_TAB_PREFIX.length).trim()
    return derived || null
  }
  return null
}

/**
 * Collects the exact set of chat/session IDs belonging to THIS conversation only:
 * the conversation's own ID, its bound bot session IDs (`group_bot_session_binding`),
 * and session IDs of associated sub-chats / handoff tabs spawned from this conversation.
 */
export function collectConversationScopedChatIds(args: {
  conversationId?: ConversationId | null
  boundSessionIds?: readonly string[]
  associatedTabs?: readonly Pick<ConversationAssociatedTab, 'sessionId' | 'tabId'>[]
}): string[] {
  const seen = new Set<string>()
  const add = (value: string | null | undefined): void => {
    const trimmed = value?.trim()
    if (trimmed) {
      seen.add(trimmed)
    }
  }
  add(args.conversationId)
  for (const sessionId of args.boundSessionIds ?? []) {
    add(sessionId)
  }
  for (const tab of args.associatedTabs ?? []) {
    add(associatedTabSessionId(tab))
  }
  return [...seen]
}

export type ConversationBotItemScope = {
  scopedChatIds: ReadonlySet<string>
  scopedDelegationIds: ReadonlySet<string>
  peopleConversationId?: string
}

/**
 * Strict inclusion predicate for Bot items in a People DM or Group sidebar:
 * matches ONLY when the item's chat/session ID is explicitly bound to this conversation
 * (or one of its own spawned associated sub-chat/handoff sessions) or links to one of
 * this conversation's delegations, or records this conversation as its People origin.
 */
export function botItemBelongsToConversation(
  item: Pick<BotItem, 'chat' | 'links'>,
  scope: ConversationBotItemScope
): boolean {
  if (scope.scopedChatIds.has(item.chat.id)) {
    return true
  }
  const conversationId = scope.peopleConversationId
  if (
    conversationId &&
    (item.chat.startedIn === `dm:${conversationId}` ||
      item.chat.startedIn === `group:${conversationId}`)
  ) {
    return true
  }
  if (
    scope.scopedDelegationIds.size > 0 &&
    item.links.some((link) => link.kind === 'delegation' && scope.scopedDelegationIds.has(link.ref))
  ) {
    return true
  }
  return false
}

export function filterConversationScopedBotItems(
  items: readonly BotItem[],
  scope: ConversationBotItemScope
): BotItem[] {
  if (
    scope.scopedChatIds.size === 0 &&
    scope.scopedDelegationIds.size === 0 &&
    !scope.peopleConversationId
  ) {
    return []
  }
  return items.filter((item) => botItemBelongsToConversation(item, scope))
}

const PEOPLE_LINK = /^knotport:\/\/people\/(?:dm|direct|group)\/([^/?#]+)(?:\/message\/[^/?#]+)?$/

/**
 * Whether an item kept in its owner's Home links back to this conversation. A Home item can't record
 * where it started, so it carries the conversation as its origin, or as a link in older items. Such an item is the owner's
 * alone: it belongs in what only they see, never in the conversation's own (shared) items.
 */
export function botItemLinksToConversation(
  item: Pick<BotItem, 'links' | 'origin'>,
  conversationId: string
): boolean {
  return (
    item.origin?.conversationId === conversationId ||
    item.links.some(
      (link) => link.kind === 'url' && PEOPLE_LINK.exec(link.ref)?.[1] === conversationId
    )
  )
}
