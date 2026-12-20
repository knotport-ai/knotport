// Per-account active direct-chat session runner: lifecycle wiring and authenticated request execution.
import type { AccountId } from '../../../shared/conversations/people'
import type { ConversationId } from '../../../shared/conversations/chat-view'
import { scopePeopleAuth } from '../desktop-social-session-fence'
import { ChatOutbox } from './chat-outbox'
import { ChatRealtime } from './chat-realtime'
import { ChatReceiptFlusher } from './chat-receipt-flusher'
import { applyRealtimeChatEvent, runChatSyncCycle } from './chat-session-sync'
import {
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks,
  type ChatSessionRunnerPorts,
  enqueueChatSyncWork
} from './chat-session-state'
export {
  CHAT_POLL_MS,
  CHAT_OFF_RESULT,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks,
  type ChatSessionRunnerPorts,
  emitHydratedFromStoreIfNeeded,
  enqueueChatSyncWork,
  callChatApi
} from './chat-session-state'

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
    localOwnerMentions: ports.listLocalOwnerMentionBots && {
      accountId,
      listBots: ports.listLocalOwnerMentionBots
    },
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
