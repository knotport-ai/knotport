// Bounded entry + 24 MiB byte-weighted LRU caches and revision-tagged in-flight deduplication for `ChatClientStore`.
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import type {
  ChatHistoryPage,
  ChatResult,
  ConversationId,
  DirectConversationView,
  GroupConversationView,
  GroupHistoryPage,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import {
  createCombinedHistoryByteBudget,
  estimateCachedHistoryBytes,
  MAX_CACHED_HISTORY_BYTES
} from './chat-client-cache-budget'

export {
  estimateCachedHistoryBytes,
  estimateMessageMemoryBytes,
  MAX_CACHED_HISTORY_BYTES
} from './chat-client-cache-budget'

export type CachedConversationHistory = {
  conversation: DirectConversationView
  messages: readonly MessageView[]
  hasMore: boolean
  nextBeforeSequence: number | null
}

export type CachedGroupHistory = {
  conversation: GroupConversationView
  messages: readonly MessageView[]
  hasMore: boolean
  nextBeforeSequence: number | null
}

type InFlightEntry<T> = { rev: number; promise: Promise<T> }

export const MAX_LRU_ENTRIES = 64
const OFF_CHAT_RESULT = { ok: false, error: { kind: 'off' } } as const

function createLruCache<K, V>(maxEntries: number) {
  const map = new Map<K, V>()
  return {
    get(key: K): V | null {
      const value = map.get(key)
      if (value === undefined) {
        return null
      }
      map.delete(key)
      map.set(key, value)
      return value
    },
    set(key: K, value: V): void {
      map.delete(key)
      map.set(key, value)
      while (map.size > maxEntries) {
        const oldest = map.keys().next().value
        if (oldest === undefined) {
          break
        }
        map.delete(oldest)
      }
    },
    has: (key: K): boolean => map.has(key),
    delete: (key: K): void => {
      map.delete(key)
    },
    clear: (): void => map.clear()
  }
}

export function createChatClientCache(
  api: ChatApi,
  getAccountGeneration: () => number,
  getConversationRevision: (conversationId: ConversationId) => number,
  options?: { maxHistoryBytes?: number }
) {
  const maxHistoryBytes = options?.maxHistoryBytes ?? MAX_CACHED_HISTORY_BYTES
  const rawHistory = new Map<ConversationId, CachedConversationHistory>()
  const rawGroupHistory = new Map<ConversationId, CachedGroupHistory>()
  const delegationsCache = createLruCache<ConversationId, readonly DelegationView[]>(
    MAX_LRU_ENTRIES
  )
  const inFlightHistory = new Map<ConversationId, InFlightEntry<ChatResult<ChatHistoryPage>>>()
  const inFlightGroupHistory = new Map<
    ConversationId,
    InFlightEntry<ChatResult<GroupHistoryPage>>
  >()
  const inFlightDelegations = new Map<ConversationId, InFlightEntry<ChatResult<DelegationView[]>>>()
  const activeRefs = new Map<ConversationId, number>()

  const isProtected = (id: ConversationId): boolean =>
    (activeRefs.get(id) ?? 0) > 0 || inFlightHistory.has(id) || inFlightGroupHistory.has(id)

  const budget = createCombinedHistoryByteBudget({
    maxBytes: maxHistoryBytes,
    isProtected,
    onEvict: (kind, id) => {
      if (kind === 'direct') {
        rawHistory.delete(id)
      } else {
        rawGroupHistory.delete(id)
      }
    }
  })

  const makeHistoryCache = <T extends { messages: readonly MessageView[] }>(
    map: Map<ConversationId, T>,
    kind: 'direct' | 'group'
  ) => ({
    get(key: ConversationId): T | null {
      const value = map.get(key)
      if (value === undefined) {
        return null
      }
      map.delete(key)
      map.set(key, value)
      budget.touch(kind, key, estimateCachedHistoryBytes(value))
      return value
    },
    set(key: ConversationId, value: T): void {
      map.delete(key)
      map.set(key, value)
      for (const [id] of map) {
        if (map.size <= MAX_LRU_ENTRIES) {
          break
        }
        if (!isProtected(id)) {
          map.delete(id)
          budget.remove(kind, id)
        }
      }
      budget.touch(kind, key, estimateCachedHistoryBytes(value))
    },
    has: (key: ConversationId): boolean => map.has(key),
    delete(key: ConversationId): void {
      map.delete(key)
      budget.remove(kind, key)
    },
    clear(): void {
      for (const id of map.keys()) {
        budget.remove(kind, id)
      }
      map.clear()
    }
  })

  const historyCache = makeHistoryCache(rawHistory, 'direct')
  const groupHistoryCache = makeHistoryCache(rawGroupHistory, 'group')

  const retainActiveConversation = (conversationId: ConversationId): (() => void) => {
    activeRefs.set(conversationId, (activeRefs.get(conversationId) ?? 0) + 1)
    let released = false
    return () => {
      if (released) {
        return
      }
      released = true
      const next = (activeRefs.get(conversationId) ?? 1) - 1
      if (next <= 0) {
        activeRefs.delete(conversationId)
        budget.enforce()
      } else {
        activeRefs.set(conversationId, next)
      }
    }
  }

  const dedupeFetch = <T>(
    conversationId: ConversationId,
    inFlight: Map<ConversationId, InFlightEntry<ChatResult<T>>>,
    run: () => Promise<ChatResult<T>>,
    onOk: (value: T) => void,
    enforceAfter = false
  ): Promise<ChatResult<T>> => {
    const rev = getConversationRevision(conversationId)
    const existing = inFlight.get(conversationId)
    if (existing && existing.rev === rev) {
      return existing.promise
    }
    const gen = getAccountGeneration()
    const promise = run().then((res) => {
      if (getAccountGeneration() !== gen) {
        return OFF_CHAT_RESULT
      }
      if (res.ok && getConversationRevision(conversationId) === rev) {
        onOk(res.value)
      }
      return res
    })
    const entry: InFlightEntry<ChatResult<T>> = { rev, promise }
    inFlight.set(conversationId, entry)
    const clear = (): void => {
      if (inFlight.get(conversationId) === entry) {
        inFlight.delete(conversationId)
        if (enforceAfter) {
          budget.enforce()
        }
      }
    }
    void promise.then(clear, clear)
    return promise
  }

  const fetchHistory = (conversationId: ConversationId) =>
    dedupeFetch(
      conversationId,
      inFlightHistory,
      () => api.history({ conversationId }),
      (v) =>
        historyCache.set(conversationId, {
          conversation: v.conversation,
          messages: v.messages,
          hasMore: v.hasMore,
          nextBeforeSequence: v.nextBeforeSequence
        }),
      true
    )

  const fetchGroupHistory = (conversationId: ConversationId) =>
    dedupeFetch(
      conversationId,
      inFlightGroupHistory,
      () => api.groupHistory({ conversationId }),
      (v) =>
        groupHistoryCache.set(conversationId, {
          conversation: v.conversation,
          messages: v.messages,
          hasMore: v.hasMore,
          nextBeforeSequence: v.nextBeforeSequence
        }),
      true
    )

  const fetchDelegations = (conversationId: ConversationId) =>
    dedupeFetch(
      conversationId,
      inFlightDelegations,
      () => api.listDelegations({ conversationId, state: 'all', limit: 200 }),
      (v) => delegationsCache.set(conversationId, v)
    )

  return {
    historyCache,
    groupHistoryCache,
    delegationsCache,
    fetchHistory,
    fetchGroupHistory,
    fetchDelegations,
    retainActiveConversation,
    getTotalCachedHistoryBytes: budget.totalBytes,
    syncGroupSnapshots(groups: readonly GroupConversationView[] | undefined): void {
      for (const group of groups ?? []) {
        const cached = groupHistoryCache.get(group.id)
        if (cached) {
          groupHistoryCache.set(group.id, { ...cached, conversation: group })
        }
      }
    },
    evictConversation(conversationId: ConversationId): void {
      historyCache.delete(conversationId)
      groupHistoryCache.delete(conversationId)
      delegationsCache.delete(conversationId)
    },
    clear(): void {
      rawHistory.clear()
      rawGroupHistory.clear()
      budget.clear()
      delegationsCache.clear()
      inFlightHistory.clear()
      inFlightGroupHistory.clear()
      inFlightDelegations.clear()
    }
  }
}
