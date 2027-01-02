// Electron-free and SQLite-free operations contract for `ChatStore` across the worker boundary.
import { join } from 'node:path'
import type { AccountId } from '../../../shared/conversations/people'
import type {
  BotId,
  BotMemberSpeakingModeView,
  BotMentionableByView,
  ChatHistoryPage,
  ClientMessageId,
  ConversationId,
  DelegationId,
  DirectConversationView,
  GroupConversationView,
  GroupHistoryPage,
  GroupSpeakingModeView,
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
import type { ChatStore } from './chat-store'
import type { DirectChatAnswer } from './chat-store-direct-replacement'
import type { StoredGroupCreateOutboxRow, StoredOutboxRow } from './chat-store-schema'
import type { SyncApplyOutcome } from './chat-store-sync'
import type { ChatStoreProjection } from './chat-store-worker-protocol'

export const DEFAULT_HISTORY_PAGE_LIMIT = 50

export function chatStoreDatabasePath(userDataPath: string, accountId: AccountId): string {
  const safeName = accountId.replace(/[^A-Za-z0-9_-]/g, '_')
  return join(userDataPath, 'people-chat', `${safeName}.sqlite`)
}

export const CHAT_STORE_MUTATING_OPS = [
  'applyBootstrap',
  'applySyncBatch',
  'upsertConversation',
  'upsertGroupConversation',
  'applyConversationPreferences',
  'refreshConversationSnapshots',
  'applyHistoryPage',
  'enqueueOutboxMessage',
  'markOutboxSending',
  'acknowledgeSentMessage',
  'recordOutboxRetry',
  'markOutboxTerminalFailed',
  'retryFailedMessage',
  'discardUnsentMessage',
  'advanceLocalReadSequence',
  'applyAckedCursor',
  'createPendingGroup',
  'completePendingGroupCreate',
  'recordGroupCreateRetry',
  'deleteLocalConversation',
  'recordLegacyMigration',
  'setBotSessionBinding',
  'upsertDelegation',
  'upsertDelegations'
] as const satisfies readonly (keyof ChatStore)[]

export const CHAT_STORE_READ_OPS = [
  'listOutboxHeads',
  'listGroupCreateOutbox',
  'resetOutboxBackoff',
  'listPendingCursorAcks',
  'readHistoryPage',
  'readGroupHistoryPage',
  'getLegacyMigrationConversationId',
  'getBotSessionBinding',
  'listDelegations',
  'getDelegation'
] as const satisfies readonly (keyof ChatStore)[]

export type ChatStoreMutatingOp = (typeof CHAT_STORE_MUTATING_OPS)[number]
export type ChatStoreReadOp = (typeof CHAT_STORE_READ_OPS)[number]
export type ChatStoreWorkerOp = ChatStoreMutatingOp | ChatStoreReadOp

const MUTATING_SET = new Set<string>(CHAT_STORE_MUTATING_OPS)
const READ_SET = new Set<string>(CHAT_STORE_READ_OPS)

export function isChatStoreMutatingOp(op: string): op is ChatStoreMutatingOp {
  return MUTATING_SET.has(op)
}

export function isChatStoreWorkerOp(op: string): op is ChatStoreWorkerOp {
  return MUTATING_SET.has(op) || READ_SET.has(op)
}

export type PendingCursorAck = {
  conversationId: ConversationId
  targetDeliveredSeq: number
  ackedDeliveredSeq: number
  targetReadSeq: number
  ackedReadSeq: number
}

export type ReadHistoryPageOutcome = {
  view: ChatHistoryPage
  needsServerFetch: boolean
  fetchBeforeSequence: number | null
}

export type ReadGroupHistoryPageOutcome = {
  view: GroupHistoryPage
  needsServerFetch: boolean
  fetchBeforeSequence: number | null
}

export type CreatePendingGroupArgs = {
  conversationId: ConversationId
  clientOperationId: string
  title: string
  speakingMode: GroupSpeakingModeView
  origin: 'native' | 'imported'
  folderWorkspaceId: string | null
  sidebarOrder: number | null
  memberAccountIds: readonly AccountId[]
  botMembers: readonly {
    botId: BotId
    displayName: string
    agentKind: string
    avatarSeed: string
    mentionableBy?: BotMentionableByView
    speakingMode?: BotMemberSpeakingModeView
    sessionId?: string
  }[]
  createdAt: string
  payloadJson: string
}

/** Main-thread handle for one account's SQLite store: synchronous cached snapshot projection plus async worker calls. */
export type ChatStoreSession = {
  ready(): Promise<void>
  close(): Promise<void>
  getSyncHead(): { cursor: string; streamSeq: number } | null
  listConversationsByPeer(): Partial<Record<AccountId, DirectConversationView>>
  listGroups(): GroupConversationView[]
  listBotSessionIdsByConversation(): Partial<Record<ConversationId, string[]>>
  getConversationByPeer(peerAccountId: AccountId): DirectConversationView | null
  getConversationView(conversationId: ConversationId): DirectConversationView | null
  getGroupView(conversationId: ConversationId): GroupConversationView | null
  hasConversation(conversationId: ConversationId): boolean
  hasUndeliveredOutgoing(): boolean
  applyBootstrap(bootstrap: ChatBootstrapResponse): Promise<SyncApplyOutcome>
  applySyncBatch(
    events: readonly SyncEventSnapshot[],
    nextCursor: string,
    lastStreamSeq: number
  ): Promise<SyncApplyOutcome>
  upsertConversation(
    snapshot: ConversationSnapshot,
    how?: DirectChatAnswer
  ): Promise<DirectConversationView | null>
  upsertGroupConversation(snapshot: ConversationSnapshot): Promise<GroupConversationView | null>
  applyConversationPreferences(preferences: ConversationPreferencesSnapshot): Promise<boolean>
  refreshConversationSnapshots(
    conversations: readonly ConversationSnapshot[]
  ): Promise<ConversationId[]>
  applyHistoryPage(
    conversationId: ConversationId,
    messages: readonly MessageSnapshot[],
    hasMore: boolean,
    requestedBeforeSequence: number | null
  ): Promise<void>
  enqueueOutboxMessage(args: {
    conversationId: ConversationId
    clientId: ClientMessageId
    body: string
    createdAt: string
    senderKind?: 'person' | 'bot'
    senderBotId?: BotId | null
    kind?: 'text' | 'bot_reply'
    mentions?: readonly MessageMentionView[]
    metadata?: Record<string, unknown>
  }): Promise<MessageView>
  markOutboxSending(
    clientId: ClientMessageId,
    mentions?: readonly MessageMentionView[]
  ): Promise<ConversationId | null>
  acknowledgeSentMessage(snapshot: MessageSnapshot): Promise<MessageView | null>
  recordOutboxRetry(
    clientId: ClientMessageId,
    attempts: number,
    nextAt: number,
    lastError: string
  ): Promise<ConversationId | null>
  markOutboxTerminalFailed(
    clientId: ClientMessageId,
    reason: MessageFailureReason,
    failedBots?: readonly MessageFailedBotView[],
    /** The chat that refused it. A message that moved to a newer chat since stays queued there. */
    sentTo?: ConversationId
  ): Promise<MessageView | null>
  retryFailedMessage(
    clientId: ClientMessageId,
    withoutBotIds?: readonly BotId[]
  ): Promise<MessageView | null>
  discardUnsentMessage(clientId: ClientMessageId): Promise<ConversationId | null>
  listOutboxHeads(): Promise<StoredOutboxRow[]>
  listGroupCreateOutbox(): Promise<StoredGroupCreateOutboxRow[]>
  resetOutboxBackoff(): Promise<void>
  advanceLocalReadSequence(
    conversationId: ConversationId,
    sequence: number
  ): Promise<{ moved: boolean; targetSequence: number; clearedMark?: boolean }>
  applyAckedCursor(cursor: ConversationCursorSnapshot): Promise<boolean>
  listPendingCursorAcks(): Promise<PendingCursorAck[]>
  readHistoryPage(
    conversationId: ConversationId,
    options?: { beforeSequence?: number | null; limit?: number }
  ): Promise<ReadHistoryPageOutcome | null>
  readGroupHistoryPage(
    conversationId: ConversationId,
    options?: { beforeSequence?: number | null; limit?: number }
  ): Promise<ReadGroupHistoryPageOutcome | null>
  createPendingGroup(args: CreatePendingGroupArgs): Promise<GroupConversationView>
  completePendingGroupCreate(
    provisionalConvId: ConversationId,
    snapshot: ConversationSnapshot
  ): Promise<GroupConversationView | null>
  recordGroupCreateRetry(
    convId: ConversationId,
    attempts: number,
    nextAt: number,
    lastError: string
  ): Promise<void>
  deleteLocalConversation(convId: ConversationId): Promise<boolean>
  getLegacyMigrationConversationId(legacyGroupId: string): Promise<ConversationId | null>
  recordLegacyMigration(
    legacyGroupId: string,
    conversationId: ConversationId,
    migratedAt: string
  ): Promise<void>
  getBotSessionBinding(convId: ConversationId, botId: BotId): Promise<string | null>
  setBotSessionBinding(convId: ConversationId, botId: BotId, sessionId: string): Promise<void>
  upsertDelegation(snapshot: DelegationSnapshot): Promise<DelegationView>
  upsertDelegations(snapshots: readonly DelegationSnapshot[]): Promise<DelegationView[]>
  listDelegations(
    convId: ConversationId,
    options?: { state?: 'open' | 'settled' | 'all'; limit?: number }
  ): Promise<DelegationView[]>
  getDelegation(delegationId: DelegationId): Promise<DelegationView | null>
}

export class ChatStoreProjectionCache {
  private syncHead: { cursor: string; streamSeq: number } | null = null
  private conversationsByPeer: Partial<Record<AccountId, DirectConversationView>> = {}
  private readonly conversationsById = new Map<ConversationId, DirectConversationView>()
  private groups: GroupConversationView[] = []
  private readonly groupsById = new Map<ConversationId, GroupConversationView>()
  private botSessionIdsByConversation: Partial<Record<ConversationId, string[]>> = {}
  private undeliveredOutgoing = false

  apply(projection: ChatStoreProjection | undefined): void {
    if (!projection) {
      return
    }
    this.syncHead = projection.syncHead
    this.conversationsByPeer = projection.conversationsByPeer
    this.groups = projection.groups ?? []
    this.botSessionIdsByConversation = projection.botSessionIdsByConversation ?? {}
    this.undeliveredOutgoing = projection.hasUndeliveredOutgoing
    this.conversationsById.clear()
    for (const view of Object.values(projection.conversationsByPeer)) {
      if (view) {
        this.conversationsById.set(view.id, view)
      }
    }
    this.groupsById.clear()
    for (const group of this.groups) {
      this.groupsById.set(group.id, group)
    }
  }

  getSyncHead(): { cursor: string; streamSeq: number } | null {
    return this.syncHead
  }

  listConversationsByPeer(): Partial<Record<AccountId, DirectConversationView>> {
    return this.conversationsByPeer
  }

  listGroups(): GroupConversationView[] {
    return this.groups
  }

  listBotSessionIdsByConversation(): Partial<Record<ConversationId, string[]>> {
    return this.botSessionIdsByConversation
  }

  getConversationByPeer(peerAccountId: AccountId): DirectConversationView | null {
    return this.conversationsByPeer[peerAccountId] ?? null
  }

  getConversationView(conversationId: ConversationId): DirectConversationView | null {
    return this.conversationsById.get(conversationId) ?? null
  }

  getGroupView(conversationId: ConversationId): GroupConversationView | null {
    return this.groupsById.get(conversationId) ?? null
  }

  hasConversation(conversationId: ConversationId): boolean {
    return this.conversationsById.has(conversationId) || this.groupsById.has(conversationId)
  }

  hasUndeliveredOutgoing(): boolean {
    return this.undeliveredOutgoing
  }
}
