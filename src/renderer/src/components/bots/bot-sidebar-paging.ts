import { useCallback, useState, useSyncExternalStore } from 'react'

const listeners = new Set<() => void>()
const unsaved = new Map<string, boolean>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

function expanded(key: string): boolean {
  const local = unsaved.get(key)
  if (local !== undefined) {
    return local
  }
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function toggleExpansion(key: string): void {
  const open = !expanded(key)
  try {
    if (open) {
      localStorage.setItem(key, '1')
    } else {
      localStorage.removeItem(key)
    }
    unsaved.delete(key)
  } catch {
    unsaved.set(key, open)
  }
  for (const notify of listeners) {
    notify()
  }
}

type BotSidebarPaging = {
  showAllWorkspaces: boolean
  chatSteps: Readonly<Record<string, number>>
  /** The chats folded as older are listed. */
  showOlderChats: boolean
}

const initialPaging: BotSidebarPaging = {
  showAllWorkspaces: false,
  chatSteps: {},
  showOlderChats: false
}
const pagingByBot = new Map<string, BotSidebarPaging>()

export function pruneBotSidebarPaging(liveKeys: ReadonlySet<string>): void {
  for (const key of pagingByBot.keys()) {
    if (!liveKeys.has(key)) {
      pagingByBot.delete(key)
    }
  }
}

function remember(key: string, next: BotSidebarPaging): BotSidebarPaging {
  if (next.showAllWorkspaces || next.showOlderChats || Object.keys(next.chatSteps).length > 0) {
    pagingByBot.set(key, next)
  } else {
    pagingByBot.delete(key)
  }
  return next
}

/** Keep explicitly expanded pages when scrolling unmounts a bot row. Its setters keep their
 *  identity, so the memoized rows they reach don't re-render. */
export function useBotSidebarPaging(key: string, viewer?: string) {
  // Group rooms retain their session-only paging. Bot chat preferences contain no chat IDs.
  const storageKey = viewer ? JSON.stringify(['bot-earlier-chats', viewer, key]) : null
  const persisted = useSyncExternalStore(
    subscribe,
    () => (storageKey ? expanded(storageKey) : null),
    () => null
  )
  const [paging, setPaging] = useState(() => pagingByBot.get(key) ?? initialPaging)
  const update = useCallback(
    (change: (current: BotSidebarPaging) => BotSidebarPaging) =>
      setPaging((current) => remember(key, change(current))),
    [key]
  )
  const toggleWorkspaces = useCallback(
    () => update((current) => ({ ...current, showAllWorkspaces: !current.showAllWorkspaces })),
    [update]
  )
  const toggleOlderChats = useCallback(
    () =>
      storageKey
        ? toggleExpansion(storageKey)
        : update((current) => ({ ...current, showOlderChats: !current.showOlderChats })),
    [storageKey, update]
  )
  const setChatSteps = useCallback(
    (chatId: string, count: number) =>
      update((current) => {
        const chatSteps = { ...current.chatSteps }
        if (count === 0) {
          delete chatSteps[chatId]
        } else {
          chatSteps[chatId] = count
        }
        return { ...current, chatSteps }
      }),
    [update]
  )
  return {
    ...paging,
    showOlderChats: persisted ?? paging.showOlderChats,
    toggleWorkspaces,
    toggleOlderChats,
    setChatSteps
  }
}
