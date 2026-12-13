// Bounded LRU caches and revision-tagged in-flight request deduplication for `ChatClientStore`.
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

type InFlightEntry<T> = {
  rev: number
  promise: Promise<T>
}

const MAX_LRU_ENTRIES = 64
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
      if (map.has(key)) {
        map.delete(key)
      }
      map.set(key, value)
      while (map.size > maxEntries) {
        const oldest = map.keys().next().value
        if (oldest === undefined) {
          break
        }
        map.delete(oldest)
      }
    },
    has(key: K): boolean {
      return map.has(key)
    },
    delete(key: K): void {
      map.delete(key)
    },
    clear(): void {
      map.clear()
    }
  }
}

export function createChatClientCache(
  api: ChatApi,
  getAccountGeneration: () => number,
  getConversationRevision: (conversationId: ConversationId) => number
) {
  const historyCache = createLruCache<ConversationId, CachedConversationHistory>(MAX_LRU_ENTRIES)
  const groupHistoryCache = createLruCache<ConversationId, CachedGroupHistory>(MAX_LRU_ENTRIES)
  const delegationsCache = createLruCache<ConversationId, readonly DelegationView[]>(
    MAX_LRU_ENTRIES
  )
  const inFlightHistory = new Map<ConversationId, InFlightEntry<ChatResult<ChatHistoryPage>>>()
  const inFlightGroupHistory = new Map<
    ConversationId,
    InFlightEntry<ChatResult<GroupHistoryPage>>
  >()
  const inFlightDelegations = new Map<ConversationId, InFlightEntry<ChatResult<DelegationView[]>>>()

  const fetchHistory = (conversationId: ConversationId): Promise<ChatResult<ChatHistoryPage>> => {
    const rev = getConversationRevision(conversationId)
    const existing = inFlightHistory.get(conversationId)
    if (existing && existing.rev === rev) {
      return existing.promise
    }
    const accountGeneration = getAccountGeneration()
    const promise = api.history({ conversationId }).then((res) => {
      if (getAccountGeneration() !== accountGeneration) {
        return OFF_CHAT_RESULT
      }
      if (res.ok && getConversationRevision(conversationId) === rev) {
        historyCache.set(conversationId, {
          conversation: res.value.conversation,
          messages: res.value.messages,
          hasMore: res.value.hasMore,
          nextBeforeSequence: res.value.nextBeforeSequence
        })
      }
      return res
    })
    const entry: InFlightEntry<ChatResult<ChatHistoryPage>> = { rev, promise }
    inFlightHistory.set(conversationId, entry)
    const clear = (): void => {
      if (inFlightHistory.get(conversationId) === entry) {
        inFlightHistory.delete(conversationId)
      }
    }
    void promise.then(clear, clear)
    return promise
  }

  const fetchGroupHistory = (
    conversationId: ConversationId
  ): Promise<ChatResult<GroupHistoryPage>> => {
    const rev = getConversationRevision(conversationId)
    const existing = inFlightGroupHistory.get(conversationId)
    if (existing && existing.rev === rev) {
      return existing.promise
    }
    const accountGeneration = getAccountGeneration()
    const promise = api.groupHistory({ conversationId }).then((res) => {
      if (getAccountGeneration() !== accountGeneration) {
        return OFF_CHAT_RESULT
      }
      if (res.ok && getConversationRevision(conversationId) === rev) {
        groupHistoryCache.set(conversationId, {
          conversation: res.value.conversation,
          messages: res.value.messages,
          hasMore: res.value.hasMore,
          nextBeforeSequence: res.value.nextBeforeSequence
        })
      }
      return res
    })
    const entry: InFlightEntry<ChatResult<GroupHistoryPage>> = { rev, promise }
    inFlightGroupHistory.set(conversationId, entry)
    const clear = (): void => {
      if (inFlightGroupHistory.get(conversationId) === entry) {
        inFlightGroupHistory.delete(conversationId)
      }
    }
    void promise.then(clear, clear)
    return promise
  }

  const fetchDelegations = (
    conversationId: ConversationId
  ): Promise<ChatResult<DelegationView[]>> => {
    const rev = getConversationRevision(conversationId)
    const existing = inFlightDelegations.get(conversationId)
    if (existing && existing.rev === rev) {
      return existing.promise
    }
    const accountGeneration = getAccountGeneration()
    const promise = api
      .listDelegations({ conversationId, state: 'all', limit: 200 })
      .then((res) => {
        if (getAccountGeneration() !== accountGeneration) {
          return OFF_CHAT_RESULT
        }
        if (res.ok && getConversationRevision(conversationId) === rev) {
          delegationsCache.set(conversationId, res.value)
        }
        return res
      })
    const entry: InFlightEntry<ChatResult<DelegationView[]>> = { rev, promise }
    inFlightDelegations.set(conversationId, entry)
    const clear = (): void => {
      if (inFlightDelegations.get(conversationId) === entry) {
        inFlightDelegations.delete(conversationId)
      }
    }
    void promise.then(clear, clear)
    return promise
  }

  return {
    historyCache,
    groupHistoryCache,
    delegationsCache,
    fetchHistory,
    fetchGroupHistory,
    fetchDelegations,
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
      historyCache.clear()
      groupHistoryCache.clear()
      delegationsCache.clear()
      inFlightHistory.clear()
      inFlightGroupHistory.clear()
      inFlightDelegations.clear()
    }
  }
}
