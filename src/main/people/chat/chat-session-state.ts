import type { AccountId } from '../../../shared/conversations/people'
import type {
  ChatError,
  ChatResult,
  ConversationId,
  DirectConversationView,
  GroupJoinRequestsChangedEvent,
  MessageView
} from '../../../shared/conversations/chat-view'
import {
  chatErrorOf,
  type MessageSnapshot,
  type ParsedChatSyncEvent
} from '../../../shared/conversations/chat-wire'
import type { WithSyncAuth } from '../people-service'
import type { SyncAuth } from '../people-sync-client'
import type { ChatOutbox } from './chat-outbox'
import type { ChatRealtime, ChatRealtimeSocketFactory } from './chat-realtime'
import type { ChatReceiptFlusher } from './chat-receipt-flusher'
import type { ChatStoreSession } from './chat-store-ops'
import { ChatRequestError, type ChatSyncClient } from './chat-sync-client'

export const CHAT_POLL_MS = 5_000
export const CHAT_OFF_RESULT = { ok: false, error: { kind: 'off' } } as const

export type ActiveChatSession = {
  readonly accountId: AccountId
  readonly withAuth: WithSyncAuth
  readonly store: ChatStoreSession
  readonly outbox: ChatOutbox
  readonly receipts: ChatReceiptFlusher
  readonly realtime: ChatRealtime
  readonly opens: Map<AccountId, Promise<ChatResult<DirectConversationView>>>
  readonly historyBackfills: Map<ConversationId, Promise<ChatResult<void>>>
  readonly delegationRefreshes: Map<ConversationId, Promise<void>>
  readonly delegationRefreshAt: Map<ConversationId, number>
  reachable: boolean
  realtimeConnected: boolean
  deviceId: string | null
  pollFailures: number
  /** Sync stopped before events it could not apply yet; nothing else may ever ask for them again. */
  syncUnfinished: boolean
  pollTimer: ReturnType<typeof setTimeout> | null
  syncChain: Promise<void>
  hydratedFromStore: boolean
  stopped: boolean
}

export type ChatSessionRunnerCallbacks = {
  isCurrent: (s: ActiveChatSession) => boolean
  emit: (touchedConversationIds: ConversationId[], pushedMessages?: MessageView[]) => void
  teardownIfCurrent: (s: ActiveChatSession) => void
  onAccountDeleted?: () => void
  onCollaborationChanged?: (accountId: string, collections: unknown) => void
  /** One of this account's own contact remarks changed, possibly on another device. */
  onContactRemarkUpdated?: (accountId: string) => void
  onJoinRequestsChanged?: (event: GroupJoinRequestsChangedEvent) => void
  onAgentRunEvent?: (event: ParsedChatSyncEvent) => void
  onDelegationEvent?: (event: ParsedChatSyncEvent) => void
  onRealtimeConnected?: (deviceId: string | null) => void
  /** A chat's newest messages were read, as when it is opened. */
  onConversationOpened?: (conversationId: ConversationId) => void
  onMessageSnapshotsObserved?: (snapshots: readonly MessageSnapshot[]) => void
  onConversationsSynced?: (
    touchedConversationIds: ConversationId[],
    opts?: { isBootstrap?: boolean; isPresenceSync?: boolean }
  ) => void
}

export type ChatSessionRunnerPorts = {
  client: ChatSyncClient
  withAuth: WithSyncAuth
  openStore: (accountId: AccountId) => ChatStoreSession
  socketFactory?: ChatRealtimeSocketFactory
  pollMs?: number
  now?: () => number
  random?: () => number
}

export function emitHydratedFromStoreIfNeeded(
  s: ActiveChatSession,
  cb: ChatSessionRunnerCallbacks
): void {
  if (s.hydratedFromStore || !cb.isCurrent(s) || s.stopped) {
    return
  }
  s.hydratedFromStore = true
  const hydratedIds = [
    ...Object.values(s.store.listConversationsByPeer()).flatMap((conv) => (conv ? [conv.id] : [])),
    ...s.store.listGroups().map((group) => group.id)
  ]
  if (hydratedIds.length > 0) {
    cb.emit(hydratedIds)
  }
}

export function enqueueChatSyncWork(
  s: ActiveChatSession,
  cb: ChatSessionRunnerCallbacks,
  work: () => Promise<void>
): Promise<void> {
  const run = (): Promise<void> | undefined => (cb.isCurrent(s) && !s.stopped ? work() : undefined)
  s.syncChain = s.syncChain.then(run, run)
  return s.syncChain
}

export async function callChatApi<T>(
  s: ActiveChatSession,
  withAuth: WithSyncAuth,
  cb: ChatSessionRunnerCallbacks,
  call: (auth: SyncAuth) => Promise<T>
): Promise<ChatResult<T>> {
  try {
    const res = await withAuth(call)
    if (res.status === 'ok') {
      if (cb.isCurrent(s)) {
        s.pollFailures = 0
        if (!s.reachable) {
          s.reachable = true
          cb.emit([])
        }
      }
      return { ok: true, value: res.value }
    }
    cb.teardownIfCurrent(s)
    return CHAT_OFF_RESULT
  } catch (error) {
    const reached = error instanceof ChatRequestError
    if (cb.isCurrent(s) && s.reachable !== reached) {
      s.reachable = reached
      cb.emit([])
    }
    if (!reached) {
      return { ok: false, error: { kind: 'unreachable' } }
    }
    const err: ChatError = chatErrorOf(
      error.statusCode,
      error.errorCode ?? null,
      error.retryAfterSeconds,
      error.discussionReason
    )
    return { ok: false, error: err }
  }
}
