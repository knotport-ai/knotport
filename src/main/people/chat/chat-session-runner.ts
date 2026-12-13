// Per-account active direct-chat session runner: lifecycle wiring and authenticated request execution.
import type { AccountId } from '../../../shared/conversations/people'
import type {
  ChatError,
  ChatResult,
  ConversationId,
  DirectConversationView,
  MessageView
} from '../../../shared/conversations/chat-view'
import { chatErrorOf, type ParsedChatSyncEvent } from '../../../shared/conversations/chat-wire'
import { scopePeopleAuth } from '../desktop-social-session-fence'
import type { WithSyncAuth } from '../people-service'
import type { SyncAuth } from '../people-sync-client'
import { ChatOutbox } from './chat-outbox'
import { ChatRealtime, type ChatRealtimeSocketFactory } from './chat-realtime'
import { ChatReceiptFlusher } from './chat-receipt-flusher'
import { applyRealtimeChatEvent, runChatSyncCycle } from './chat-session-sync'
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
  onAgentRunEvent?: (event: ParsedChatSyncEvent) => void
  onDelegationEvent?: (event: ParsedChatSyncEvent) => void
  onRealtimeConnected?: (deviceId: string | null) => void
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

export function createActiveChatSession(
  accountId: AccountId,
  ports: ChatSessionRunnerPorts,
  cb: ChatSessionRunnerCallbacks
): ActiveChatSession {
  const store = ports.openStore(accountId)
  let session!: ActiveChatSession
  const withAuth = scopePeopleAuth(ports.withAuth, () => cb.isCurrent(session) && !session.stopped)
  const setReachable = (reachable: boolean): void => {
    if (!cb.isCurrent(session)) {
      return
    }
    if (reachable) {
      session.pollFailures = 0
    }
    if (session.reachable !== reachable) {
      session.reachable = reachable
      cb.emit([])
    }
  }
  const emitIfCurrent = (ids: ConversationId[]): void => {
    if (cb.isCurrent(session)) {
      cb.emit(ids)
    }
  }
  const queueSync = (bootstrap: boolean): Promise<void> =>
    enqueueChatSyncWork(session, cb, () =>
      runChatSyncCycle(session, ports.client, withAuth, cb, bootstrap)
    )
  const outbox = new ChatOutbox({
    store,
    client: ports.client,
    withAuth,
    onTouched: emitIfCurrent,
    onReachable: setReachable,
    now: ports.now,
    random: ports.random
  })
  const receipts = new ChatReceiptFlusher({
    store,
    client: ports.client,
    withAuth,
    onTouched: emitIfCurrent,
    random: ports.random
  })
  const realtime = new ChatRealtime({
    client: ports.client,
    withAuth,
    getSyncHead: () => store.getSyncHead(),
    onEvent: (event, cursor, streamSeq) =>
      enqueueChatSyncWork(session, cb, () =>
        applyRealtimeChatEvent(session, ports.client, withAuth, cb, event, cursor, streamSeq)
      ),
    onResyncRequired: (_reason, bootstrap) => void queueSync(bootstrap),
    onDeviceId: (deviceId) => {
      if (cb.isCurrent(session)) {
        session.deviceId = deviceId
      }
    },
    onConnectionChanged: (connected) => {
      if (!cb.isCurrent(session)) {
        return
      }
      session.realtimeConnected = connected
      if (connected) {
        setReachable(true)
        void queueSync(false)
        cb.onRealtimeConnected?.(session.deviceId)
      }
      cb.emit([])
    },
    onAccountDeleted: () => {
      if (cb.isCurrent(session)) {
        cb.teardownIfCurrent(session)
        cb.onAccountDeleted?.()
      }
    },
    socketFactory: ports.socketFactory,
    random: ports.random
  })
  session = {
    accountId,
    withAuth,
    store,
    outbox,
    receipts,
    realtime,
    opens: new Map(),
    historyBackfills: new Map(),
    delegationRefreshes: new Map(),
    delegationRefreshAt: new Map(),
    reachable: true,
    realtimeConnected: false,
    deviceId: null,
    pollFailures: 0,
    pollTimer: null,
    syncChain: Promise.resolve(),
    hydratedFromStore: false,
    stopped: false
  }
  return session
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
      error.retryAfterSeconds
    )
    return { ok: false, error: err }
  }
}
