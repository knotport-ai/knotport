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

type Counts = { total: number; rows: ReadonlyMap<string, number> }
export const useMessageCounts = create<Counts>(() => ({ total: 0, rows: new Map() }))

export function publishMessageCount(key: string, count: number): void {
  useMessageCounts.setState((state) => {
    const old = state.rows.get(key) ?? 0
    if (old === count) {
      return state
    }
    const rows = new Map(state.rows)
    if (count) {
      rows.set(key, count)
    } else {
      rows.delete(key)
    }
    return { rows, total: state.total - old + count }
  })
}
