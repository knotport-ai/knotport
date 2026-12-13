// Lightweight external store publishing live `Needs you` counts for active People DM & Group chat
// right-sidebar Home panels so the RightSidebar `Home` tab badge updates reactively.
import { useSyncExternalStore } from 'react'

const countsByScope = new Map<string, number>()
const listeners = new Set<() => void>()

function emit(): void {
  listeners.forEach((listener) => listener())
}

export function publishConversationNeedsYou(scopeKey: string, count: number): void {
  const normalized = Math.max(0, Math.floor(count))
  if ((countsByScope.get(scopeKey) ?? 0) === normalized) {
    return
  }
  if (normalized === 0) {
    countsByScope.delete(scopeKey)
  } else {
    countsByScope.set(scopeKey, normalized)
  }
  emit()
}

export function clearConversationNeedsYou(scopeKey: string): void {
  if (!countsByScope.has(scopeKey)) {
    return
  }
  countsByScope.delete(scopeKey)
  emit()
}

export function useConversationNeedsYouCount(scopeKey: string | null): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => (scopeKey ? (countsByScope.get(scopeKey) ?? 0) : 0)
  )
}
