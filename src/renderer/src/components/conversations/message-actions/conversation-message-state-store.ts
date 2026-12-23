// Persistent per-conversation local UI state for pinned, soft-deleted, and reported messages.
import { useSyncExternalStore } from 'react'

export type ConversationMessageLocalState = {
  pinnedIds: readonly string[]
  deletedIds: readonly string[]
  reportedIds: readonly string[]
}

type PersistedStateMap = Record<string, ConversationMessageLocalState>

const STORAGE_KEY = 'knotport:conversation-message-state:v1'

const EMPTY_STATE: ConversationMessageLocalState = {
  pinnedIds: [],
  deletedIds: [],
  reportedIds: []
}

const NO_IDS: readonly string[] = []
/** Messages hidden while the server deletes them. In memory only, so a lost request never hides one. */
const pendingDeletes = new Map<string, readonly string[]>()

const listeners = new Set<() => void>()
let cache: PersistedStateMap | null = null

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
  }
  return out
}

function loadStateMap(): PersistedStateMap {
  if (cache !== null) {
    return cache
  }
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (!raw) {
      cache = {}
      return cache
    }
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') {
      cache = {}
      return cache
    }
    const next: PersistedStateMap = {}
    for (const [key, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object') {
        continue
      }
      const record = entry as Record<string, unknown>
      const pinnedIds = readStringArray(record.pinnedIds)
      const deletedIds = readStringArray(record.deletedIds)
      const reportedIds = readStringArray(record.reportedIds)
      if (pinnedIds.length > 0 || deletedIds.length > 0 || reportedIds.length > 0) {
        next[key] = { pinnedIds, deletedIds, reportedIds }
      }
    }
    cache = next
    return cache
  } catch {
    cache = {}
    return cache
  }
}

function saveStateMap(next: PersistedStateMap): void {
  cache = next
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
  for (const listener of listeners) {
    listener()
  }
}

function updateConversationState(
  scopeKey: string,
  updater: (prev: ConversationMessageLocalState) => ConversationMessageLocalState
): void {
  if (!scopeKey) {
    return
  }
  const currentMap = loadStateMap()
  const prev = currentMap[scopeKey] ?? EMPTY_STATE
  const next = updater(prev)
  if (
    next.pinnedIds === prev.pinnedIds &&
    next.deletedIds === prev.deletedIds &&
    next.reportedIds === prev.reportedIds
  ) {
    return
  }
  const nextMap = { ...currentMap }
  if (
    next.pinnedIds.length === 0 &&
    next.deletedIds.length === 0 &&
    next.reportedIds.length === 0
  ) {
    delete nextMap[scopeKey]
  } else {
    nextMap[scopeKey] = next
  }
  saveStateMap(nextMap)
}

export function subscribeConversationMessageState(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getConversationMessageState(scopeKey: string): ConversationMessageLocalState {
  if (!scopeKey) {
    return EMPTY_STATE
  }
  return loadStateMap()[scopeKey] ?? EMPTY_STATE
}

export function useConversationMessageState(scopeKey: string): ConversationMessageLocalState {
  return useSyncExternalStore(
    subscribeConversationMessageState,
    () => getConversationMessageState(scopeKey),
    () => EMPTY_STATE
  )
}

function setPendingDeletes(scopeKey: string, ids: readonly string[]): void {
  if (ids.length > 0) {
    pendingDeletes.set(scopeKey, ids)
  } else {
    pendingDeletes.delete(scopeKey)
  }
  for (const listener of listeners) {
    listener()
  }
}

/** Hides messages at once, before the server has answered the request to delete them. */
export function beginConversationMessageDeletes(
  scopeKey: string,
  messageIds: readonly string[]
): void {
  if (messageIds.length > 0) {
    const pending = pendingDeletes.get(scopeKey) ?? NO_IDS
    setPendingDeletes(scopeKey, [...new Set([...pending, ...messageIds])])
  }
}

/** Ends the wait: a message the server deleted stays hidden, one it kept shows again. */
export function settleConversationMessageDelete(
  scopeKey: string,
  messageId: string,
  deleted: boolean
): void {
  if (deleted) {
    deleteConversationMessages(scopeKey, [messageId])
  }
  const pending = pendingDeletes.get(scopeKey) ?? NO_IDS
  if (pending.includes(messageId)) {
    setPendingDeletes(
      scopeKey,
      pending.filter((id) => id !== messageId)
    )
  }
}

export function usePendingConversationMessageDeletes(scopeKey: string): readonly string[] {
  return useSyncExternalStore(
    subscribeConversationMessageState,
    () => pendingDeletes.get(scopeKey) ?? NO_IDS,
    () => NO_IDS
  )
}

export function pinConversationMessage(scopeKey: string, messageId: string): void {
  updateConversationState(scopeKey, (prev) => {
    if (prev.pinnedIds.includes(messageId)) {
      return prev
    }
    return { ...prev, pinnedIds: [...prev.pinnedIds, messageId] }
  })
}

export function unpinConversationMessage(scopeKey: string, messageId: string): void {
  updateConversationState(scopeKey, (prev) => {
    if (!prev.pinnedIds.includes(messageId)) {
      return prev
    }
    return { ...prev, pinnedIds: prev.pinnedIds.filter((id) => id !== messageId) }
  })
}

export function togglePinConversationMessage(scopeKey: string, messageId: string): boolean {
  const wasPinned = getConversationMessageState(scopeKey).pinnedIds.includes(messageId)
  if (wasPinned) {
    unpinConversationMessage(scopeKey, messageId)
    return false
  }
  pinConversationMessage(scopeKey, messageId)
  return true
}

export function deleteConversationMessages(scopeKey: string, messageIds: readonly string[]): void {
  if (messageIds.length === 0) {
    return
  }
  const idSet = new Set(messageIds)
  updateConversationState(scopeKey, (prev) => {
    const nextDeleted = [...prev.deletedIds]
    for (const id of idSet) {
      if (!nextDeleted.includes(id)) {
        nextDeleted.push(id)
      }
    }
    const nextPinned = prev.pinnedIds.filter((id) => !idSet.has(id))
    return {
      ...prev,
      deletedIds: nextDeleted,
      pinnedIds: nextPinned
    }
  })
}

export function reportConversationMessage(scopeKey: string, messageId: string): void {
  updateConversationState(scopeKey, (prev) => {
    if (prev.reportedIds.includes(messageId)) {
      return prev
    }
    return { ...prev, reportedIds: [...prev.reportedIds, messageId] }
  })
}

export function resetConversationMessageStateForTest(): void {
  cache = {}
  pendingDeletes.clear()
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY)
  } catch {
    // Ignore storage unavailability.
  }
  for (const listener of listeners) {
    listener()
  }
}
