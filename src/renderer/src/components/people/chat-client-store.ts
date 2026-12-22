// Shared external store over `window.api.chat`, plus bounded LRU caches, in-flight request
// deduplication, per-conversation revisions, idle/hover prefetching, and receipt state derivation.
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import type {
  ChatHistoryPage,
  ChatResult,
  ChatSnapshot,
  ConversationId,
  GroupHistoryPage,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { discardConversationContext } from '../conversations/conversation-context-snapshot'
import {
  createChatClientCache,
  type CachedConversationHistory,
  type CachedGroupHistory
} from './chat-client-cache'
import { createPushedMessages } from './chat-client-pushed-messages'
import { awaitAccountSnapshot } from './chat-client-store-readiness'
import { shareStructure } from './chat-snapshot-sharing'

export type { CachedConversationHistory, CachedGroupHistory }
export {
  chatErrorSentence,
  deriveLiveServerState,
  mergeConversationMessages
} from './chat-conversation-state'

export type ChatClientStore = {
  api: ChatApi | null
  refreshBotDirectory: (expectedAccountId: AccountId, manual: boolean) => Promise<boolean>
  /** Moves the account's bots here from an offline computer. */
  rebindBots: (expectedAccountId: AccountId, replaceUnreadableKey: boolean) => Promise<boolean>
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => ChatSnapshot
  getConversationRevision: (conversationId: ConversationId) => number
  getRecentMessages: (conversationId: ConversationId) => readonly MessageView[]
  getCachedHistory: (conversationId: ConversationId) => CachedConversationHistory | null
  setCachedHistory: (conversationId: ConversationId, page: CachedConversationHistory) => void
  fetchHistory: (conversationId: ConversationId) => Promise<ChatResult<ChatHistoryPage>>
  getCachedGroupHistory: (conversationId: ConversationId) => CachedGroupHistory | null
  setCachedGroupHistory: (conversationId: ConversationId, page: CachedGroupHistory) => void
  fetchGroupHistory: (conversationId: ConversationId) => Promise<ChatResult<GroupHistoryPage>>
  getCachedDelegations: (conversationId: ConversationId) => readonly DelegationView[] | null
  setCachedDelegations: (
    conversationId: ConversationId,
    delegations: readonly DelegationView[]
  ) => void
  fetchDelegations: (conversationId: ConversationId) => Promise<ChatResult<DelegationView[]>>
  prefetchConversation: (conversationId: ConversationId) => void
  prefetchGroup: (conversationId: ConversationId) => void
  prefetchPeer: (personId: AccountId) => void
  retainActiveConversation?: (conversationId: ConversationId) => () => void
}

const OFF_CHAT_SNAPSHOT: ChatSnapshot = { status: 'off' }
const OFF_CHAT_RESULT = { ok: false, error: { kind: 'off' } } as const
const EMPTY_MESSAGES: readonly MessageView[] = []
const MAX_IDLE_PREFETCH_CONVERSATIONS = 8
const MAX_IDLE_PREFETCH_GROUPS = 8
let sharedChatStore: ChatClientStore | null = null

export function resetChatClientStoreForTest(): void {
  sharedChatStore = null
}

export function getChatClientStore(): ChatClientStore {
  if (sharedChatStore) {
    return sharedChatStore
  }
  const api: ChatApi | null = window.api?.chat ?? null
  if (!api) {
    sharedChatStore = {
      api: null,
      refreshBotDirectory: async () => false,
      rebindBots: async () => false,
      subscribe: () => () => {},
      getSnapshot: () => OFF_CHAT_SNAPSHOT,
      getConversationRevision: () => 0,
      getRecentMessages: () => EMPTY_MESSAGES,
      getCachedHistory: () => null,
      setCachedHistory: () => {},
      fetchHistory: () => Promise.resolve(OFF_CHAT_RESULT),
      getCachedGroupHistory: () => null,
      setCachedGroupHistory: () => {},
      fetchGroupHistory: () => Promise.resolve(OFF_CHAT_RESULT),
      getCachedDelegations: () => null,
      setCachedDelegations: () => {},
      fetchDelegations: () => Promise.resolve(OFF_CHAT_RESULT),
      prefetchConversation: () => {},
      prefetchGroup: () => {},
      prefetchPeer: () => {},
      retainActiveConversation: () => () => {}
    }
    return sharedChatStore
  }

  let current: ChatSnapshot = OFF_CHAT_SNAPSHOT
  let cachedAccountId: AccountId | null = null
  let accountGeneration = 0
  let globalRevision = 0
  const conversationRevisions = new Map<ConversationId, number>()
  const inFlightOpen = new Set<AccountId>()
  let started = false
  let heard = false
  let idlePrefetchPending = false
  const idlePrefetchedIds = new Set<ConversationId>()
  const listeners = new Set<() => void>()

  const getConversationRevision = (conversationId: ConversationId): number =>
    globalRevision + (conversationRevisions.get(conversationId) ?? 0)

  const cache = createChatClientCache(api, () => accountGeneration, getConversationRevision)
  const { byConv: pushedByConv, record: recordPushedMessages } = createPushedMessages(cache)

  const clearAccountCaches = (): void => {
    cache.clear()
    pushedByConv.clear()
    inFlightOpen.clear()
    idlePrefetchedIds.clear()
    conversationRevisions.clear()
  }

  const prefetchConversation = (conversationId: ConversationId): void => {
    if (!cache.historyCache.has(conversationId)) {
      void cache.fetchHistory(conversationId).catch(() => undefined)
    }
    if (!cache.delegationsCache.has(conversationId)) {
      void cache.fetchDelegations(conversationId).catch(() => undefined)
    }
  }

  const prefetchGroup = (conversationId: ConversationId): void => {
    if (!cache.groupHistoryCache.has(conversationId)) {
      void cache.fetchGroupHistory(conversationId).catch(() => undefined)
    }
    if (!cache.delegationsCache.has(conversationId)) {
      void cache.fetchDelegations(conversationId).catch(() => undefined)
    }
  }

  const scheduleIdlePrefetch = (snapshot: ChatSnapshot): void => {
    if (idlePrefetchPending || snapshot.status !== 'ready') {
      return
    }
    const directIds = Object.values(snapshot.conversationsByPeer)
      .flatMap((conv) => (conv ? [conv.id] : []))
      .slice(0, MAX_IDLE_PREFETCH_CONVERSATIONS)
      .filter((id) => !idlePrefetchedIds.has(id) && !cache.historyCache.has(id))
    const groupIds = (snapshot.groups ?? [])
      .map((group) => group.id)
      .slice(0, MAX_IDLE_PREFETCH_GROUPS)
      .filter((id) => !idlePrefetchedIds.has(id) && !cache.groupHistoryCache.has(id))
    if (directIds.length === 0 && groupIds.length === 0) {
      return
    }
    idlePrefetchPending = true
    const accountAtSchedule = accountGeneration
    const run = (): void => {
      idlePrefetchPending = false
      if (accountGeneration !== accountAtSchedule) {
        return
      }
      for (const id of directIds) {
        idlePrefetchedIds.add(id)
        prefetchConversation(id)
      }
      for (const id of groupIds) {
        idlePrefetchedIds.add(id)
        prefetchGroup(id)
      }
    }
    const idleWindow = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
    }
    if (typeof idleWindow.requestIdleCallback === 'function') {
      idleWindow.requestIdleCallback(run, { timeout: 1_500 })
    } else {
      globalThis.setTimeout(run, 250)
    }
  }

  const take = (
    incoming: ChatSnapshot,
    touchedConversationIds: readonly ConversationId[] | null,
    pushedMessages?: readonly MessageView[]
  ): void => {
    const next =
      current.status === 'ready' &&
      incoming.status === 'ready' &&
      current.accountId === incoming.accountId
        ? shareStructure(current, incoming)
        : incoming
    const nextAccountId = next.status === 'ready' ? next.accountId : null
    if (nextAccountId !== cachedAccountId) {
      if (cachedAccountId !== null) {
        discardConversationContext(cachedAccountId)
        clearAccountCaches()
      }
      cachedAccountId = nextAccountId
      accountGeneration += 1
      globalRevision += 1
    } else if (touchedConversationIds === null || touchedConversationIds.length === 0) {
      globalRevision += 1
    } else {
      for (const id of touchedConversationIds) {
        conversationRevisions.set(id, (conversationRevisions.get(id) ?? 0) + 1)
      }
    }
    cache.syncGroupSnapshots(next.status === 'ready' ? next.groups : undefined)
    if (
      current.status === 'ready' &&
      next.status === 'ready' &&
      current.accountId === next.accountId
    ) {
      const activeGroupIds = new Set((next.groups ?? []).map((group) => group.id))
      for (const prevGroup of current.groups ?? []) {
        if (!activeGroupIds.has(prevGroup.id)) {
          discardConversationContext(current.accountId, prevGroup.id)
          cache.evictConversation(prevGroup.id)
          pushedByConv.delete(prevGroup.id)
          idlePrefetchedIds.delete(prevGroup.id)
        }
      }
    }
    recordPushedMessages(pushedMessages)
    current = next
    scheduleIdlePrefetch(next)
    listeners.forEach((l) => l())
  }

  sharedChatStore = {
    api,
    subscribe: (listener) => {
      if (!started) {
        started = true
        api.onChanged((event) => {
          heard = true
          take(event.snapshot, event.touchedConversationIds, event.pushedMessages)
        })
        void api
          .snapshot()
          .then((initial) => {
            if (!heard) {
              take(initial, null)
            }
          })
          .catch(() => undefined)
      }
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => current,
    refreshBotDirectory: async (expectedAccountId, manual) => {
      // Hold an early picker or Retry until the first snapshot settles instead of dropping it.
      if (!(await awaitAccountSnapshot(() => current, listeners, expectedAccountId))) {
        return false
      }
      return api.refreshBotDirectory({ expectedAccountId, manual }).catch(() => false)
    },
    rebindBots: (expectedAccountId, replaceUnreadableKey) =>
      api.rebindBots({ expectedAccountId, replaceUnreadableKey }).catch(() => false),
    getConversationRevision,
    getRecentMessages: (conversationId) => pushedByConv.get(conversationId)?.list ?? EMPTY_MESSAGES,
    getCachedHistory: (conversationId) => cache.historyCache.get(conversationId),
    setCachedHistory: (conversationId, page) => {
      cache.historyCache.set(conversationId, page)
    },
    fetchHistory: cache.fetchHistory,
    getCachedGroupHistory: (conversationId) => cache.groupHistoryCache.get(conversationId),
    setCachedGroupHistory: (conversationId, page) => {
      cache.groupHistoryCache.set(conversationId, page)
    },
    fetchGroupHistory: cache.fetchGroupHistory,
    getCachedDelegations: (conversationId) => cache.delegationsCache.get(conversationId),
    setCachedDelegations: (conversationId, delegations) => {
      cache.delegationsCache.set(conversationId, delegations)
    },
    fetchDelegations: cache.fetchDelegations,
    retainActiveConversation: cache.retainActiveConversation,
    prefetchConversation,
    prefetchGroup,
    prefetchPeer: (personId) => {
      if (current.status !== 'ready') {
        return
      }
      const existing = current.conversationsByPeer[personId]
      if (existing) {
        prefetchConversation(existing.id)
        return
      }
      if (inFlightOpen.has(personId)) {
        return
      }
      inFlightOpen.add(personId)
      const openingGeneration = accountGeneration
      void api
        .open({ person: personId, expectedAccountId: current.accountId })
        .then((res) => {
          if (res.ok && accountGeneration === openingGeneration) {
            prefetchConversation(res.value.id)
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (accountGeneration === openingGeneration) {
            inFlightOpen.delete(personId)
          }
        })
    }
  }
  return sharedChatStore
}
