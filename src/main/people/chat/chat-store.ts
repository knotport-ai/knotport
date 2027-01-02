// Per-account SQLite persistence for direct and unified group conversations, message history,
// outbox queue, and sync cursor head (`SyncDatabase` in WAL mode with `0o600` file hardening).
import { chmod, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { AccountId } from '../../../shared/conversations/people'
import type {
  BotId,
  ClientMessageId,
  ConversationId,
  DelegationId,
  DirectConversationView,
  GroupConversationView,
  MessageFailedBotView,
  MessageFailureReason,
  MessageMentionView,
  MessageView
} from '../../../shared/conversations/chat-view'
import type {
  ChatBootstrapResponse,
  ConversationCursorSnapshot,
  ConversationPreferencesSnapshot,
  ConversationSnapshot,
  DelegationSnapshot,
  DelegationView,
  MessageSnapshot,
  SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import { configureSqliteDefaults } from '../../sqlite/incremental-auto-vacuum'
import SyncDatabase from '../../sqlite/sync-database'
import * as botSessionOps from './chat-store-bot-session-ops'
import * as delegationOps from './chat-store-delegation-ops'
import type { DirectChatAnswer } from './chat-store-direct-replacement'
import * as groupOps from './chat-store-group-ops'
import {
  chatStoreDatabasePath,
  DEFAULT_HISTORY_PAGE_LIMIT,
  type CreatePendingGroupArgs
} from './chat-store-ops'
import * as outboxOps from './chat-store-outbox-ops'
import * as readOps from './chat-store-reads'
import {
  migrateChatStoreSchema,
  parseConversationRow,
  type StoredGroupCreateOutboxRow,
  type StoredOutboxRow
} from './chat-store-schema'
import { applyBootstrapInDb, applySyncBatchInDb, type SyncApplyOutcome } from './chat-store-sync'
import * as upsertOps from './chat-store-upsert'

export { chatStoreDatabasePath, DEFAULT_HISTORY_PAGE_LIMIT }

type HistoryPageOptions = { beforeSequence?: number | null; limit?: number }

async function hardenDatabaseFilesAsync(dbPath: (string & {}) | ':memory:'): Promise<void> {
  if (dbPath === ':memory:' || process.platform === 'win32') {
    return
  }
  await Promise.all(
    [dbPath, `${dbPath}-wal`, `${dbPath}-shm`].map((t) => chmod(t, 0o600).catch(() => undefined))
  )
}

export class ChatStore {
  private readonly db: SyncDatabase
  private closed = false

  constructor(
    readonly accountId: AccountId,
    dbPath: (string & {}) | ':memory:'
  ) {
    this.db = new SyncDatabase(dbPath, { timeout: 5_000 })
    configureSqliteDefaults(this.db, dbPath, { synchronous: 'NORMAL' })
    migrateChatStoreSchema(this.db)
    this.db
      .prepare(`UPDATE message SET state = 'queued' WHERE server_seq IS NULL AND state = 'sending'`)
      .run()
  }

  static async open(accountId: AccountId, dbPath: (string & {}) | ':memory:'): Promise<ChatStore> {
    if (dbPath !== ':memory:') {
      await mkdir(dirname(dbPath), { recursive: true, mode: 0o700 })
    }
    const store = new ChatStore(accountId, dbPath)
    await hardenDatabaseFilesAsync(dbPath)
    return store
  }

  shrinkMemory(): void {
    if (!this.closed) {
      this.db.pragma('shrink_memory')
    }
  }

  close(): void {
    if (!this.closed) {
      this.closed = true
      this.db.close()
    }
  }

  private tx<T>(work: () => T): T {
    this.db.exec('SAVEPOINT chat_store_tx')
    try {
      const value = work()
      this.db.exec('RELEASE chat_store_tx')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK TO chat_store_tx')
      this.db.exec('RELEASE chat_store_tx')
      throw error
    }
  }

  getSyncHead(): { cursor: string; streamSeq: number } | null {
    const row = this.db
      .prepare('SELECT cursor, stream_seq FROM sync_head WHERE account = ?')
      .get(this.accountId)
    return row ? { cursor: String(row.cursor), streamSeq: Number(row.stream_seq) } : null
  }

  applyBootstrap(bootstrap: ChatBootstrapResponse): SyncApplyOutcome {
    return this.tx(() => applyBootstrapInDb(this.db, this.accountId, bootstrap))
  }

  applySyncBatch(
    events: readonly SyncEventSnapshot[],
    nextCursor: string,
    lastStreamSeq: number
  ): SyncApplyOutcome {
    return this.tx(() =>
      applySyncBatchInDb(this.db, this.accountId, events, nextCursor, lastStreamSeq)
    )
  }

  upsertConversation(snapshot: ConversationSnapshot, how?: DirectChatAnswer) {
    return this.tx(() => {
      const u = upsertOps.upsertConversationSnapshotInDb(this.db, this.accountId, snapshot, how)
      return u && u.row.kind === 'direct'
        ? readOps.buildConversationViewInDb(this.db, this.accountId, u.row)
        : null
    })
  }

  upsertGroupConversation(snapshot: ConversationSnapshot): GroupConversationView | null {
    return this.tx(() => {
      const u = upsertOps.upsertConversationSnapshotInDb(this.db, this.accountId, snapshot)
      return u && u.row.kind === 'group'
        ? readOps.buildGroupConversationViewInDb(this.db, this.accountId, u.row)
        : null
    })
  }

  applyConversationPreferences(preferences: ConversationPreferencesSnapshot): boolean {
    return this.tx(() => upsertOps.applyConversationPreferencesInDb(this.db, preferences))
  }

  refreshConversationSnapshots(conversations: readonly ConversationSnapshot[]): ConversationId[] {
    return this.tx(() =>
      conversations
        .filter(
          (s) => upsertOps.upsertConversationSnapshotInDb(this.db, this.accountId, s)?.changed
        )
        .map((s) => s.id)
    )
  }

  applyHistoryPage(
    conversationId: ConversationId,
    messages: readonly MessageSnapshot[],
    hasMore: boolean,
    requestedBeforeSequence: number | null
  ): void {
    this.tx(() =>
      readOps.applyHistoryPageInDb(
        this.db,
        conversationId,
        messages,
        hasMore,
        requestedBeforeSequence
      )
    )
  }

  enqueueOutboxMessage(
    args: Parameters<typeof outboxOps.enqueueOutboxMessageInDb>[2]
  ): MessageView {
    return this.tx(() => outboxOps.enqueueOutboxMessageInDb(this.db, this.accountId, args))
  }

  markOutboxSending(id: ClientMessageId, mentions?: readonly MessageMentionView[]) {
    return this.tx(() => outboxOps.markOutboxSendingInDb(this.db, id, mentions))
  }
  acknowledgeSentMessage = (s: MessageSnapshot) =>
    this.tx(() => outboxOps.acknowledgeSentMessageInDb(this.db, this.accountId, s))
  recordOutboxRetry(id: ClientMessageId, attempts: number, nextAt: number, lastError: string) {
    return this.tx(() => outboxOps.recordOutboxRetryInDb(this.db, id, attempts, nextAt, lastError))
  }
  markOutboxTerminalFailed(
    id: ClientMessageId,
    reason: MessageFailureReason,
    bots?: readonly MessageFailedBotView[],
    sentTo?: ConversationId
  ) {
    return this.tx(() =>
      outboxOps.markOutboxTerminalFailedInDb(this.db, this.accountId, id, reason, bots, sentTo)
    )
  }
  retryFailedMessage(id: ClientMessageId, withoutBotIds?: readonly BotId[]) {
    return this.tx(() =>
      outboxOps.retryFailedMessageInDb(this.db, this.accountId, id, withoutBotIds)
    )
  }
  discardUnsentMessage(id: ClientMessageId) {
    return this.tx(() => outboxOps.discardUnsentMessageInDb(this.db, id))
  }
  listOutboxHeads = (): StoredOutboxRow[] => outboxOps.listOutboxHeadsInDb(this.db)
  listGroupCreateOutbox = (): StoredGroupCreateOutboxRow[] =>
    groupOps.listGroupCreateOutboxInDb(this.db)
  resetOutboxBackoff(): void {
    this.db.prepare('UPDATE outbox SET next_at = 0 WHERE next_at > 0').run()
    this.db.prepare('UPDATE group_create_outbox SET next_at = 0 WHERE next_at > 0').run()
  }
  advanceLocalReadSequence = (id: ConversationId, seq: number) =>
    this.tx(() => readOps.advanceLocalReadSequenceInDb(this.db, id, seq))
  applyAckedCursor = (c: ConversationCursorSnapshot) =>
    this.tx(() => upsertOps.applyCursorEventInDb(this.db, this.accountId, c, null))
  listPendingCursorAcks = () => readOps.listPendingCursorAcksInDb(this.db)
  hasUndeliveredOutgoing = (): boolean =>
    readOps.hasUndeliveredOutgoingInDb(this.db, this.accountId)
  getConversationByPeer(peerAccountId: AccountId): DirectConversationView | null {
    const row = this.db
      .prepare(
        `SELECT ${upsertOps.CONVERSATION_COLUMNS} FROM conversation WHERE kind = 'direct' AND peer_account_id = ?`
      )
      .get(peerAccountId)
    return row
      ? readOps.buildConversationViewInDb(this.db, this.accountId, parseConversationRow(row))
      : null
  }
  getConversationView(conversationId: ConversationId): DirectConversationView | null {
    const c = upsertOps.getStoredConversationInDb(this.db, conversationId)
    return c && c.kind === 'direct'
      ? readOps.buildConversationViewInDb(this.db, this.accountId, c)
      : null
  }
  getGroupView(conversationId: ConversationId): GroupConversationView | null {
    const c = upsertOps.getStoredConversationInDb(this.db, conversationId)
    return c && c.kind === 'group'
      ? readOps.buildGroupConversationViewInDb(this.db, this.accountId, c)
      : null
  }
  listConversationsByPeer(): Partial<Record<AccountId, DirectConversationView>> {
    return readOps.listConversationsByPeerInDb(this.db, this.accountId)
  }
  listGroups(): GroupConversationView[] {
    return readOps.listGroupConversationsInDb(this.db, this.accountId)
  }
  readHistoryPage(id: ConversationId, options: HistoryPageOptions = {}) {
    return readOps.readHistoryPageInDb(this.db, this.accountId, id, options)
  }
  readGroupHistoryPage(id: ConversationId, options: HistoryPageOptions = {}) {
    return readOps.readGroupHistoryPageInDb(this.db, this.accountId, id, options)
  }
  createPendingGroup(args: CreatePendingGroupArgs): GroupConversationView {
    return this.tx(() => {
      groupOps.createPendingGroupInDb(this.db, this.accountId, args)
      return readOps.buildGroupConversationViewInDb(
        this.db,
        this.accountId,
        upsertOps.getStoredConversationInDb(this.db, args.conversationId)!
      )
    })
  }
  completePendingGroupCreate(provisionalConvId: ConversationId, snapshot: ConversationSnapshot) {
    return this.tx(() => {
      groupOps.completePendingGroupCreateInDb(this.db, provisionalConvId, snapshot.id)
      const u = upsertOps.upsertConversationSnapshotInDb(this.db, this.accountId, snapshot)
      return u && u.row.kind === 'group'
        ? readOps.buildGroupConversationViewInDb(this.db, this.accountId, u.row)
        : null
    })
  }
  recordGroupCreateRetry(
    convId: ConversationId,
    attempts: number,
    nextAt: number,
    lastError: string
  ) {
    this.tx(() => groupOps.recordGroupCreateRetryInDb(this.db, convId, attempts, nextAt, lastError))
  }
  deleteLocalConversation = (convId: ConversationId): boolean =>
    this.tx(() => groupOps.deleteLocalConversationInDb(this.db, convId))
  getLegacyMigrationConversationId = (legacyGroupId: string): ConversationId | null =>
    botSessionOps.getLegacyMigrationConversationIdInDb(this.db, legacyGroupId)
  recordLegacyMigration = (
    legacyGroupId: string,
    conversationId: ConversationId,
    migratedAt: string
  ) =>
    this.tx(() =>
      botSessionOps.recordLegacyMigrationInDb(this.db, legacyGroupId, conversationId, migratedAt)
    )
  getBotSessionBinding = (convId: ConversationId, botId: BotId): string | null =>
    botSessionOps.getBotSessionBindingInDb(this.db, convId, botId)
  listBotSessionIdsByConversation = (): Partial<Record<ConversationId, string[]>> =>
    botSessionOps.listBotSessionIdsByConversationInDb(this.db)
  setBotSessionBinding = (convId: ConversationId, botId: BotId, sessionId: string): void =>
    this.tx(() => botSessionOps.setBotSessionBindingInDb(this.db, convId, botId, sessionId))
  upsertDelegation = (snapshot: DelegationSnapshot): DelegationView =>
    this.tx(() => delegationOps.upsertDelegationInDb(this.db, snapshot))
  upsertDelegations = (snapshots: readonly DelegationSnapshot[]): DelegationView[] =>
    this.tx(() => snapshots.map((s) => delegationOps.upsertDelegationInDb(this.db, s)))
  listDelegations = (
    convId: ConversationId,
    options?: { state?: 'open' | 'settled' | 'all'; limit?: number }
  ): DelegationView[] =>
    delegationOps.listDelegationsInDb(this.db, convId, options?.state, options?.limit)
  getDelegation = (delegationId: DelegationId): DelegationView | null =>
    delegationOps.getDelegationInDb(this.db, delegationId)
}
