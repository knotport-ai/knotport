// Test fixture wrapping `ChatStore` behind the async `ChatStoreSession` microtask boundary
// (safe under `vi.useFakeTimers()`, unlike `setImmediate`-based worker transports).
import type { AccountId } from '../../../shared/conversations/people'
import { ChatStore } from './chat-store'
import { ChatStoreProjectionCache, type ChatStoreSession } from './chat-store-ops'

export function inProcessChatStoreSession(
  accountId: AccountId,
  dbPath: (string & {}) | ':memory:' = ':memory:'
): ChatStoreSession {
  const store = new ChatStore(accountId, dbPath)
  return wrapChatStoreAsSession(store)
}

export function wrapChatStoreAsSession(store: ChatStore): ChatStoreSession {
  const cache = new ChatStoreProjectionCache()
  let closed = false

  const syncProjection = (): void => {
    if (!closed) {
      cache.apply({
        syncHead: store.getSyncHead(),
        conversationsByPeer: store.listConversationsByPeer(),
        groups: store.listGroups(),
        botSessionIdsByConversation: store.listBotSessionIdsByConversation(),
        hasUndeliveredOutgoing: store.hasUndeliveredOutgoing()
      })
    }
  }
  syncProjection()

  const mutate = async <R>(work: () => R): Promise<R> => {
    const result = work()
    syncProjection()
    return result
  }

  return {
    ready: async () => undefined,
    close: async () => {
      if (!closed) {
        closed = true
        store.close()
      }
    },
    getSyncHead: () => cache.getSyncHead(),
    listConversationsByPeer: () => cache.listConversationsByPeer(),
    listGroups: () => cache.listGroups(),
    listBotSessionIdsByConversation: () => cache.listBotSessionIdsByConversation(),
    getConversationByPeer: (peer) => cache.getConversationByPeer(peer),
    getConversationView: (id) => cache.getConversationView(id),
    getGroupView: (id) => cache.getGroupView(id),
    hasConversation: (id) => cache.hasConversation(id),
    hasUndeliveredOutgoing: () => cache.hasUndeliveredOutgoing(),
    applyBootstrap: (bootstrap) => mutate(() => store.applyBootstrap(bootstrap)),
    applySyncBatch: (events, nextCursor, lastStreamSeq) =>
      mutate(() => store.applySyncBatch(events, nextCursor, lastStreamSeq)),
    upsertConversation: (snapshot, how) => mutate(() => store.upsertConversation(snapshot, how)),
    applyConversationPreferences: (preferences) =>
      mutate(() => store.applyConversationPreferences(preferences)),
    upsertGroupConversation: (snapshot) => mutate(() => store.upsertGroupConversation(snapshot)),
    refreshConversationSnapshots: (conversations) =>
      mutate(() => store.refreshConversationSnapshots(conversations)),
    applyHistoryPage: (conversationId, messages, hasMore, requestedBeforeSequence) =>
      mutate(() =>
        store.applyHistoryPage(conversationId, messages, hasMore, requestedBeforeSequence)
      ),
    enqueueOutboxMessage: (args) => mutate(() => store.enqueueOutboxMessage(args)),
    markOutboxSending: (clientId, mentions) =>
      mutate(() => store.markOutboxSending(clientId, mentions)),
    acknowledgeSentMessage: (snapshot) => mutate(() => store.acknowledgeSentMessage(snapshot)),
    recordOutboxRetry: (clientId, attempts, nextAt, lastError) =>
      mutate(() => store.recordOutboxRetry(clientId, attempts, nextAt, lastError)),
    markOutboxTerminalFailed: (clientId, reason, failedBots, sentTo) =>
      mutate(() => store.markOutboxTerminalFailed(clientId, reason, failedBots, sentTo)),
    retryFailedMessage: (clientId, withoutBotIds) =>
      mutate(() => store.retryFailedMessage(clientId, withoutBotIds)),
    discardUnsentMessage: (clientId) => mutate(() => store.discardUnsentMessage(clientId)),
    listOutboxHeads: async () => store.listOutboxHeads(),
    listGroupCreateOutbox: async () => store.listGroupCreateOutbox(),
    resetOutboxBackoff: async () => store.resetOutboxBackoff(),
    advanceLocalReadSequence: (conversationId, sequence) =>
      mutate(() => store.advanceLocalReadSequence(conversationId, sequence)),
    applyAckedCursor: (cursor) => mutate(() => store.applyAckedCursor(cursor)),
    listPendingCursorAcks: async () => store.listPendingCursorAcks(),
    readHistoryPage: async (conversationId, options) =>
      store.readHistoryPage(conversationId, options),
    readGroupHistoryPage: async (conversationId, options) =>
      store.readGroupHistoryPage(conversationId, options),
    createPendingGroup: (args) => mutate(() => store.createPendingGroup(args)),
    completePendingGroupCreate: (provisionalConvId, snapshot) =>
      mutate(() => store.completePendingGroupCreate(provisionalConvId, snapshot)),
    recordGroupCreateRetry: (convId, attempts, nextAt, lastError) =>
      mutate(() => store.recordGroupCreateRetry(convId, attempts, nextAt, lastError)),
    deleteLocalConversation: (convId) => mutate(() => store.deleteLocalConversation(convId)),
    getLegacyMigrationConversationId: async (legacyGroupId) =>
      store.getLegacyMigrationConversationId(legacyGroupId),
    recordLegacyMigration: (legacyGroupId, conversationId, migratedAt) =>
      mutate(() => store.recordLegacyMigration(legacyGroupId, conversationId, migratedAt)),
    getBotSessionBinding: async (convId, botId) => store.getBotSessionBinding(convId, botId),
    setBotSessionBinding: (convId, botId, sessionId) =>
      mutate(() => store.setBotSessionBinding(convId, botId, sessionId)),
    upsertDelegation: (snapshot) => mutate(() => store.upsertDelegation(snapshot)),
    upsertDelegations: (snapshots) => mutate(() => store.upsertDelegations(snapshots)),
    listDelegations: async (convId, options) => store.listDelegations(convId, options),
    getDelegation: async (delegationId) => store.getDelegation(delegationId)
  }
}
