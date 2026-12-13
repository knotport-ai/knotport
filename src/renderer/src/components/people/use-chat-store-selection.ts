// Subscribes to one slice of the chat store, so a chat re-renders only when its own slice changes and
// not on every CHAT_CHANGED tick from other conversations.
import { useCallback, useRef, useSyncExternalStore } from 'react'
import type { ChatSnapshot } from '../../../../shared/conversations/chat-view'
import { getChatClientStore, type ChatClientStore } from './chat-client-store'

function shallowEqual(a: object, b: object): boolean {
  const aKeys = Object.keys(a)
  if (aKeys.length !== Object.keys(b).length) {
    return false
  }
  return aKeys.every((key) => Object.is(Reflect.get(a, key), Reflect.get(b, key)))
}

/** `select` returns a flat object; the previous object is kept while every field is identical. */
export function useChatStoreSelection<T extends object>(
  select: (snapshot: ChatSnapshot, store: ChatClientStore) => T
): T {
  const store = getChatClientStore()
  const cache = useRef<T | null>(null)
  const getSelection = useCallback((): T => {
    const value = select(store.getSnapshot(), store)
    if (cache.current !== null && shallowEqual(cache.current, value)) {
      return cache.current
    }
    cache.current = value
    return value
  }, [select, store])
  return useSyncExternalStore(store.subscribe, getSelection, getSelection)
}
