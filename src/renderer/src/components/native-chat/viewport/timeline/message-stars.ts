// The messages starred in each chat, kept on this computer.
import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'knotport:message-stars:v1'
const MAX_CHATS = 400
const MAX_STARS_PER_CHAT = 500
const NO_STARS: ReadonlySet<string> = new Set()

let chats: ReadonlyMap<string, ReadonlySet<string>> | null = null
const listeners = new Set<() => void>()

function parse(value: unknown): ReadonlyMap<string, ReadonlySet<string>> {
  const next = new Map<string, ReadonlySet<string>>()
  if (!Array.isArray(value)) {
    return next
  }
  for (const entry of value.slice(-MAX_CHATS)) {
    if (Array.isArray(entry) && typeof entry[0] === 'string' && Array.isArray(entry[1])) {
      const ids = entry[1].filter((id): id is string => typeof id === 'string')
      if (ids.length > 0) {
        next.set(entry[0], new Set(ids.slice(-MAX_STARS_PER_CHAT)))
      }
    }
  }
  return next
}

function read(): ReadonlyMap<string, ReadonlySet<string>> {
  if (chats === null) {
    let stored: unknown = null
    try {
      stored = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? 'null')
    } catch {
      // Unreadable stars start over rather than break the chat.
    }
    chats = parse(stored)
  }
  return chats
}

export function toggleMessageStar(chatKey: string, messageId: string): void {
  const ids = new Set(read().get(chatKey))
  if (!ids.delete(messageId)) {
    ids.add(messageId)
  }
  const next = new Map(read())
  // Last, so the chats starred in longest ago are the ones dropped at the limit.
  next.delete(chatKey)
  if (ids.size > 0) {
    next.set(chatKey, ids)
  }
  const entries = [...next].map(([key, stars]) => [key, [...stars]] as const)
  chats = parse(entries)
  try {
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify([...chats].map(([key, stars]) => [key, [...stars]]))
    )
  } catch {
    // Storage can be full or off; the stars then last until the window closes.
  }
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useMessageStars(chatKey: string | null): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () =>
    chatKey === null ? NO_STARS : (read().get(chatKey) ?? NO_STARS)
  )
}

export function forgetMessageStarsForTest(): void {
  chats = null
}
