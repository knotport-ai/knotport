// Main-thread client for `people-chat-store-worker-entry`: serializes SQLite operations through
// `WorkerThreadRequestQueue` and maintains an atomic cached projection for synchronous snapshots.
import type { AccountId } from '../../../shared/conversations/people'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../worker-threads/worker-thread-entry-path'
import { WorkerThreadRequestQueue } from '../../worker-threads/worker-thread-request-queue'
import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import type {
  WorkerRequestTransport,
  WorkerThreadFactory
} from '../../worker-threads/worker-thread-transport'
import {
  ChatStoreProjectionCache,
  type ChatStoreSession,
  type ChatStoreWorkerOp
} from './chat-store-ops'
import type { ChatStoreWorkerRequest, ChatStoreWorkerResponse } from './chat-store-worker-protocol'

const WORKER_ENTRY_FILENAME = 'people-chat-store-worker-entry.js'
const OPERATION_TIMEOUT_MS = 10_000
const IDLE_TEARDOWN_MS = 60_000
const MAX_QUEUED_CALLS = 1_000

function spawnChatStoreWorker(): WorkerRequestTransport {
  return spawnWorkerThread(
    resolveWorkerThreadEntryPath(currentWorkerEntryLayout(__dirname), WORKER_ENTRY_FILENAME),
    { name: 'knotport-people-chat-store' }
  )
}

export class ChatStoreWorkerClient {
  private readonly queue: WorkerThreadRequestQueue<ChatStoreWorkerRequest, ChatStoreWorkerResponse>

  constructor(
    factory: WorkerThreadFactory = spawnChatStoreWorker,
    private readonly timeoutMs = OPERATION_TIMEOUT_MS
  ) {
    this.queue = new WorkerThreadRequestQueue({
      factory,
      idleTeardownMs: IDLE_TEARDOWN_MS,
      maxConsecutiveDeaths: 2,
      queueCap: {
        maxQueuedCalls: MAX_QUEUED_CALLS,
        describeFull: (req) => `too many waiting chat store calls, ${req.op} refused`
      },
      awaitRetirement: true,
      createUnavailableError: (message) => new Error(message),
      describeTimeout: (ms) => `people chat store worker timed out after ${ms}ms`,
      describeExit: (code) => `people chat store worker exited with code ${code}`,
      describeCrashLoop: (lastError) => `people chat store worker crashed repeatedly: ${lastError}`,
      onUnavailable: (error) => console.warn('[people-chat] store worker unavailable:', error)
    })
  }

  async preparePrivateCopilot(accountId: AccountId, dbPath: string): Promise<void> {
    const response = await this.queue.dispatch(
      (id) => ({ id, accountId, dbPath, op: 'preparePrivateCopilot', args: [] }),
      this.timeoutMs
    )
    if (!response.ok) {
      throw new Error(response.error)
    }
  }

  open(accountId: AccountId, dbPath: string): ChatStoreSession {
    const cache = new ChatStoreProjectionCache()
    let closed = false
    let opened = false
    let readyInFlight: Promise<void> | null = null

    const dispatchRaw = async (op: string, args: unknown[]): Promise<unknown> => {
      if (this.queue.isRetiring) {
        await this.queue.retired().catch(() => undefined)
      }
      const response = await this.queue.dispatch(
        (id) => ({ id, accountId, dbPath, op, args }),
        this.timeoutMs
      )
      if (!response.ok) {
        throw new Error(response.error)
      }
      if (!closed) {
        cache.apply(response.projection)
      }
      return response.value
    }

    // Retryable readiness: a transient startup timeout must never poison the session permanently.
    const ensureReady = (): Promise<void> => {
      if (closed) {
        return Promise.reject(new Error('People chat store session is closed'))
      }
      if (opened) {
        return Promise.resolve()
      }
      if (readyInFlight) {
        return readyInFlight
      }
      const attempt = dispatchRaw('open', []).then(
        () => {
          if (!closed) {
            opened = true
          }
          if (readyInFlight === attempt) {
            readyInFlight = null
          }
        },
        (error: unknown) => {
          if (readyInFlight === attempt) {
            readyInFlight = null
          }
          console.warn('[people-chat] store worker open failed:', error)
          throw error
        }
      )
      readyInFlight = attempt
      return attempt
    }

    void ensureReady().catch(() => undefined)

    const call = async <R>(op: ChatStoreWorkerOp, ...args: unknown[]): Promise<R> => {
      await ensureReady()
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each ChatStoreSession op dispatches to the matching ChatStore method and receives its return value unchanged.
      return (await dispatchRaw(op, args)) as R
    }

    return {
      ready: () => ensureReady(),
      close: async () => {
        if (closed) {
          return
        }
        closed = true
        opened = false
        readyInFlight = null
        await dispatchRaw('close', []).catch(() => undefined)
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
      applyBootstrap: (bootstrap) => call('applyBootstrap', bootstrap),
      applySyncBatch: (events, nextCursor, lastStreamSeq) =>
        call('applySyncBatch', events, nextCursor, lastStreamSeq),
      upsertConversation: (snapshot, how) => call('upsertConversation', snapshot, how),
      applyConversationPreferences: (preferences) =>
        call('applyConversationPreferences', preferences),
      upsertGroupConversation: (snapshot) => call('upsertGroupConversation', snapshot),
      refreshConversationSnapshots: (conversations) =>
        call('refreshConversationSnapshots', conversations),
      applyHistoryPage: (conversationId, messages, hasMore, requestedBeforeSequence) =>
        call('applyHistoryPage', conversationId, messages, hasMore, requestedBeforeSequence),
      enqueueOutboxMessage: (args) => call('enqueueOutboxMessage', args),
      markOutboxSending: (clientId, mentions) => call('markOutboxSending', clientId, mentions),
      acknowledgeSentMessage: (snapshot) => call('acknowledgeSentMessage', snapshot),
      recordOutboxRetry: (clientId, attempts, nextAt, lastError) =>
        call('recordOutboxRetry', clientId, attempts, nextAt, lastError),
      markOutboxTerminalFailed: (clientId, reason, failedBots, sentTo) =>
        call('markOutboxTerminalFailed', clientId, reason, failedBots, sentTo),
      retryFailedMessage: (clientId, withoutBotIds) =>
        call('retryFailedMessage', clientId, withoutBotIds),
      discardUnsentMessage: (clientId) => call('discardUnsentMessage', clientId),
      listOutboxHeads: () => call('listOutboxHeads'),
      listGroupCreateOutbox: () => call('listGroupCreateOutbox'),
      resetOutboxBackoff: () => call('resetOutboxBackoff'),
      advanceLocalReadSequence: (conversationId, sequence) =>
        call('advanceLocalReadSequence', conversationId, sequence),
      applyAckedCursor: (cursor) => call('applyAckedCursor', cursor),
      listPendingCursorAcks: () => call('listPendingCursorAcks'),
      readHistoryPage: (conversationId, options) =>
        call('readHistoryPage', conversationId, options ?? {}),
      readGroupHistoryPage: (conversationId, options) =>
        call('readGroupHistoryPage', conversationId, options ?? {}),
      createPendingGroup: (args) => call('createPendingGroup', args),
      completePendingGroupCreate: (provisionalConvId, snapshot) =>
        call('completePendingGroupCreate', provisionalConvId, snapshot),
      recordGroupCreateRetry: (convId, attempts, nextAt, lastError) =>
        call('recordGroupCreateRetry', convId, attempts, nextAt, lastError),
      deleteLocalConversation: (convId) => call('deleteLocalConversation', convId),
      getLegacyMigrationConversationId: (legacyGroupId) =>
        call('getLegacyMigrationConversationId', legacyGroupId),
      recordLegacyMigration: (legacyGroupId, conversationId, migratedAt) =>
        call('recordLegacyMigration', legacyGroupId, conversationId, migratedAt),
      getBotSessionBinding: (convId, botId) => call('getBotSessionBinding', convId, botId),
      setBotSessionBinding: (convId, botId, sessionId) =>
        call('setBotSessionBinding', convId, botId, sessionId),
      upsertDelegation: (snapshot) => call('upsertDelegation', snapshot),
      upsertDelegations: (snapshots) => call('upsertDelegations', snapshots),
      listDelegations: (convId, options) => call('listDelegations', convId, options ?? {}),
      getDelegation: (delegationId) => call('getDelegation', delegationId)
    }
  }

  dispose(): void {
    this.queue.dispose()
  }
}
