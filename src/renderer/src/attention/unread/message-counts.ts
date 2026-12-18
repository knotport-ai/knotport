import { create } from 'zustand'
import { normalizeUnreadCount } from '../../../../shared/notifications/unread-messages'
import type { ChatSnapshot } from '../../../../shared/conversations/chat-view'

// Server cursors already include replies to discussion threads. Never add the pushed messages again.
export function conversationUnreadTotal(
  snapshot: ChatSnapshot,
  contacts: ReadonlySet<string>
): number {
  if (snapshot.status !== 'ready') {
    return 0
  }
  const counts = new Map<string, number>()
  for (const conversation of Object.values(snapshot.conversationsByPeer)) {
    if (conversation && contacts.has(conversation.peerAccountId)) {
      counts.set(conversation.id, normalizeUnreadCount(conversation.unreadCount))
    }
  }
  for (const group of snapshot.groups ?? []) {
    counts.set(group.id, normalizeUnreadCount(group.unreadCount))
  }
  return [...counts.values()].reduce((sum, count) => sum + count, 0)
}

/**
 * Unread message counts, in two maps. `rows`: each sidebar row's own pill (a bot's chats, a legacy group's
 * completed turns). `messages`: unread conversations by source, which the Dock and the menu bar add to the
 * unread Activity count: DM and group cursors (`conversations`) and each bot's own chats. The rail's bell
 * reads neither; it counts unread Activity alone (`activity-unread-projection`). A legacy group's completed
 * turns are agent turns Activity already counts, so they are a row and never a message.
 */
type Counts = { rows: ReadonlyMap<string, number>; messages: ReadonlyMap<string, number> }
export const useMessageCounts = create<Counts>(() => ({ rows: new Map(), messages: new Map() }))

function withCount(
  map: ReadonlyMap<string, number>,
  key: string,
  count: number
): ReadonlyMap<string, number> | null {
  if ((map.get(key) ?? 0) === count) {
    return null
  }
  const next = new Map(map)
  if (count) {
    next.set(key, count)
  } else {
    next.delete(key)
  }
  return next
}

/** A sidebar row's pill count. */
export function publishMessageCount(key: string, count: number): void {
  useMessageCounts.setState((state) => {
    const rows = withCount(state.rows, key, count)
    return rows ? { rows } : state
  })
}

/** Unread conversations from one source (`conversations`, or a bot's row key), for the Dock and menu bar. */
export function publishUnreadMessages(source: string, count: number): void {
  useMessageCounts.setState((state) => {
    const messages = withCount(state.messages, source, count)
    return messages ? { messages } : state
  })
}

/** Every unread conversation, the number the Dock and menu bar add to unread Activity. */
export function selectUnreadMessageTotal(state: Counts): number {
  let total = 0
  for (const count of state.messages.values()) {
    total += count
  }
  return total
}
