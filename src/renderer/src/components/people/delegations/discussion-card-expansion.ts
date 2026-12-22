// Which discussion cards a reader opened, kept outside the transcript's rows so scrolling one out of
// view does not fold it. Never persisted.
import { useCallback, useSyncExternalStore } from 'react'
import type { ConversationId, DelegationId } from '../../../../../shared/conversations/chat-view'

const MAX_OPEN = 200
const open = new Set<string>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function resetDiscussionCardExpansionForTest(): void {
  open.clear()
}

export function useDiscussionCardExpansion(
  conversationId: ConversationId,
  delegationId: DelegationId
): [boolean, (next: boolean) => void] {
  const key = `${conversationId}:${delegationId}`
  const read = useCallback(() => open.has(key), [key])
  const expanded = useSyncExternalStore(subscribe, read, read)
  const setExpanded = useCallback(
    (next: boolean) => {
      open.delete(key)
      if (next) {
        open.add(key)
        const oldest = open.size > MAX_OPEN ? open.values().next().value : undefined
        if (oldest !== undefined) {
          open.delete(oldest)
        }
      }
      listeners.forEach((listener) => listener())
    },
    [key]
  )
  return [expanded, setExpanded]
}
