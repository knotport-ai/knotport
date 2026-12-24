import { create } from 'zustand'
import { normalizeUnreadCount } from '../../../../shared/notifications/unread-messages'
import type { ChatSnapshot, ConversationId } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  isMutedUntil,
  sumUnread,
  unreadRowMark,
  type UnreadRowMark
} from '../../../../shared/unread/unread-contract'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'

/** One unread conversation the sidebar lists: what the Chats badge counts and its click opens. */
export type UnreadChatTarget = { key: string; count: number } & (
  | { kind: 'person'; accountId: AccountId; personId: AccountId }
  | { kind: 'group'; accountId: AccountId; conversationId: ConversationId }
  | { kind: 'bot'; entryKey: string; bot: Bot; chat: BotChatTreeChat }
)

/** What a People or Groups row shows and adds to every total. */
export function conversationUnreadMark(
  conversation: { unreadCount?: number; mutedUntil?: string },
  now = Date.now()
): UnreadRowMark {
  return unreadRowMark({
    unread: normalizeUnreadCount(conversation.unreadCount ?? 0),
    muted: isMutedUntil(conversation.mutedUntil, now)
  })
}

/** The source of People and Groups targets; every other source is a bot's row key. */
export const CONVERSATION_TARGETS = 'conversations'

/** Unread People then Groups, in the order given.
 *  Server cursors already include replies to discussion threads. Never add the pushed messages again. */
export function conversationUnreadTargets(
  snapshot: Pick<
    Extract<ChatSnapshot, { status: 'ready' }>,
    'accountId' | 'conversationsByPeer' | 'groups'
  >,
  contactIds: readonly AccountId[],
  now = Date.now()
): UnreadChatTarget[] {
  const { accountId } = snapshot
  const targets = new Map<string, UnreadChatTarget>()
  for (const personId of contactIds) {
    const conversation = snapshot.conversationsByPeer[personId]
    const count = conversation ? conversationUnreadMark(conversation, now).count : 0
    if (conversation && count > 0) {
      // Not a person workspace key: only this list's identity for a contact's conversation.
      const key = `contact:${conversation.id}`
      targets.set(key, { kind: 'person', key, count, accountId, personId })
    }
  }
  for (const group of snapshot.groups ?? []) {
    const { count } = conversationUnreadMark(group, now)
    if (count > 0) {
      const key = `group:${group.id}`
      targets.set(key, { kind: 'group', key, count, accountId, conversationId: group.id })
    }
  }
  return [...targets.values()]
}

/**
 * `rows`: each bot row's own pill, the sum of its chats' numbers.
 * `dots`: the rows that count nothing but have quiet activity.
 * `mutedHomes`: the workspaces of muted bots, whose notifications stay quiet.
 * `sharedSessions`: bot sessions replying in a shared conversation, which that conversation's row counts.
 * `targets`: the unread conversations by source, the one list behind the Chats badge, the Dock and menu
 * bar's message count, and where the Chats icon jumps, so a counted message always has a place to open.
 * `order`: the sources as the sidebar lists them. A legacy group's completed turns are agent turns Activity
 * already counts, so they are a dot on its row and never a number.
 */
type Counts = {
  rows: ReadonlyMap<string, number>
  dots: ReadonlySet<string>
  sharedSessions: ReadonlySet<string>
  mutedHomes: ReadonlySet<string>
  targets: ReadonlyMap<string, readonly UnreadChatTarget[]>
  order: readonly string[]
}

const NO_COUNTS: Counts = {
  rows: new Map(),
  dots: new Set(),
  sharedSessions: new Set(),
  mutedHomes: new Set(),
  targets: new Map(),
  order: []
}
export const useMessageCounts = create<Counts>(() => NO_COUNTS)

export function resetMessageCountsForTests(): void {
  useMessageCounts.setState(NO_COUNTS, true)
}

/** A sidebar row's pill or dot. */
export function publishRowMark(key: string, { count, dot }: UnreadRowMark): void {
  useMessageCounts.setState((state) => {
    if ((state.rows.get(key) ?? 0) === count && state.dots.has(key) === dot) {
      return state
    }
    const rows = new Map(state.rows)
    const dots = new Set(state.dots)
    if (count) {
      rows.set(key, count)
    } else {
      rows.delete(key)
    }
    if (dot) {
      dots.add(key)
    } else {
      dots.delete(key)
    }
    return { rows, dots }
  })
}

export function publishMutedHome(workspaceId: string, muted: boolean): void {
  useMessageCounts.setState((state) => {
    if (state.mutedHomes.has(workspaceId) === muted) {
      return state
    }
    const mutedHomes = new Set(state.mutedHomes)
    if (muted) {
      mutedHomes.add(workspaceId)
    } else {
      mutedHomes.delete(workspaceId)
    }
    return { mutedHomes }
  })
}

export function publishSharedSessions(sharedSessions: ReadonlySet<string>): void {
  useMessageCounts.setState((state) =>
    state.sharedSessions.size === sharedSessions.size &&
    [...sharedSessions].every((id) => state.sharedSessions.has(id))
      ? state
      : { sharedSessions }
  )
}

/** The unread conversations of one source (`CONVERSATION_TARGETS`, or a bot's row key). */
export function publishUnreadTargets(source: string, next: readonly UnreadChatTarget[]): void {
  useMessageCounts.setState((state) => {
    if (next.length === 0 && !state.targets.has(source)) {
      return state
    }
    const targets = new Map(state.targets)
    if (next.length > 0) {
      targets.set(source, next)
    } else {
      targets.delete(source)
    }
    return { targets }
  })
}

export function publishUnreadTargetOrder(order: readonly string[]): void {
  useMessageCounts.setState({ order })
}

export function sumUnreadTargets(targets: readonly UnreadChatTarget[]): number {
  return sumUnread(targets)
}

/** Every unread conversation in the sidebar's order. */
export function selectUnreadTargets(state: Pick<Counts, 'targets' | 'order'>): UnreadChatTarget[] {
  return [...new Set([...state.order, ...state.targets.keys()])].flatMap(
    (source) => state.targets.get(source) ?? []
  )
}

/** Whether any row of this kind has a number: its sidebar page's dot. */
export function selectAnyUnreadTarget(
  state: Pick<Counts, 'targets'>,
  kind: UnreadChatTarget['kind']
): boolean {
  return [...state.targets.values()].some((targets) =>
    targets.some((target) => target.kind === kind && target.count > 0)
  )
}

/** The Chats badge, and what the Dock and menu bar add to unread Activity. */
export function selectUnreadMessageTotal(state: Pick<Counts, 'targets' | 'order'>): number {
  return sumUnreadTargets(selectUnreadTargets(state))
}
