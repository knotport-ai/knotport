// HTTP/WebSocket sync and bootstrap execution for an `ActiveChatSession`.
import type { ConversationId, MessageView } from '../../../shared/conversations/chat-view'
import {
  isBootstrapRequiredError,
  type SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import type { WithSyncAuth } from '../people-service'
import {
  callChatApi,
  emitHydratedFromStoreIfNeeded,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks
} from './chat-session-state'
import { settleDirectChat } from './chat-direct-chat-settlement'
import { resumeUnreadHistory } from './chat-unread-history'
import type { SyncApplyOutcome } from './chat-store-sync'
import { ChatRequestError, type ChatSyncClient } from './chat-sync-client'
import { dispatchSyncedEvents } from './chat-sync-event-dispatch'

export async function applyRealtimeChatEvent(
  s: ActiveChatSession,
  client: ChatSyncClient,
  withAuth: WithSyncAuth,
  cb: ChatSessionRunnerCallbacks,
  event: SyncEventSnapshot,
  cursor: string,
  streamSeq: number
): Promise<void> {
  await s.store.ready()
  if (!cb.isCurrent(s) || s.stopped) {
    return
  }
  emitHydratedFromStoreIfNeeded(s, cb)
  const head = s.store.getSyncHead()
  if (!head) {
    return runChatSyncCycle(s, client, withAuth, cb, true)
  }
  if (streamSeq <= head.streamSeq) {
    return
  }
  if (streamSeq > head.streamSeq + 1) {
    return runChatSyncCycle(s, client, withAuth, cb, false)
  }
  const outcome = await s.store.applySyncBatch([event], cursor, streamSeq)
  if (!cb.isCurrent(s) || s.stopped) {
    return
  }
  if (outcome.requiresBootstrap) {
    return runChatSyncCycle(s, client, withAuth, cb, !outcome.unsettledChat)
  }
  if (outcome.touchedConversationIds.length > 0) {
    cb.onConversationsSynced?.(outcome.touchedConversationIds, {
      isPresenceSync: event.type === 'conversation.updated'
    })
    cb.emit(outcome.touchedConversationIds, outcome.appliedMessages)
  }
  dispatchSyncedEvents([event], s.accountId, cb)
  s.receipts.flush()
}

/** The events after the cursor stay there, and no push may ever follow to ask for them: a poll does. */
function leaveSyncUnfinished(s: ActiveChatSession): void {
  s.syncUnfinished = true
  s.pollFailures += 1
}

export async function runChatSyncCycle(
  s: ActiveChatSession,
  client: ChatSyncClient,
  withAuth: WithSyncAuth,
  cb: ChatSessionRunnerCallbacks,
  forceBootstrap: boolean
): Promise<void> {
  await s.store.ready()
  if (!cb.isCurrent(s) || s.stopped) {
    return
  }
  emitHydratedFromStoreIfNeeded(s, cb)
  const head = forceBootstrap ? null : s.store.getSyncHead()
  if (!head) {
    return runBootstrapCycle(s, client, withAuth, cb)
  }
  let cursor = head.cursor
  let latest: SyncApplyOutcome | undefined
  const touched = new Set<ConversationId>()
  const asked = new Set<ConversationId>()
  const appliedMessages: MessageView[] = []
  const syncedEvents: SyncEventSnapshot[] = []
  for (;;) {
    try {
      const res = await withAuth((auth) => client.sync(auth, { cursor }))
      if (!cb.isCurrent(s) || s.stopped) {
        return
      }
      if (res.status === 'off') {
        cb.teardownIfCurrent(s)
        return
      }
      s.pollFailures = 0
      if (!s.reachable) {
        s.reachable = true
        cb.emit([])
      }
      const outcome = await s.store.applySyncBatch(
        res.value.events,
        res.value.next_cursor,
        res.value.last_stream_seq
      )
      if (!cb.isCurrent(s) || s.stopped) {
        return
      }
      // Asked once for each chat, so a batch that still does not apply ends in a bootstrap.
      if (outcome.unsettledChat && !asked.has(outcome.unsettledChat.id)) {
        asked.add(outcome.unsettledChat.id)
        const settled = await settleDirectChat(s, client, withAuth, cb, outcome.unsettledChat)
        if (!cb.isCurrent(s) || s.stopped) {
          return
        }
        if (settled.kind === 'found') {
          settled.changed.forEach((id) => touched.add(id))
          continue
        }
        if (settled.kind === 'error') {
          // A bootstrap moves the cursor past this batch, and its deletions and edits would never come again.
          leaveSyncUnfinished(s)
          break
        }
      }
      if (outcome.requiresBootstrap) {
        return await runBootstrapCycle(s, client, withAuth, cb)
      }
      latest = outcome
      outcome.touchedConversationIds.forEach((id) => touched.add(id))
      if (outcome.appliedMessages?.length) {
        appliedMessages.push(...outcome.appliedMessages)
      }
      syncedEvents.push(...res.value.events)
      cursor = res.value.next_cursor
      if (!res.value.has_more) {
        s.syncUnfinished = false
        break
      }
    } catch (error) {
      if (!cb.isCurrent(s) || s.stopped) {
        return
      }
      if (
        error instanceof ChatRequestError &&
        isBootstrapRequiredError(error.statusCode, error.errorCode ?? null, error.bootstrapRequired)
      ) {
        return runBootstrapCycle(s, client, withAuth, cb)
      }
      s.reachable = error instanceof ChatRequestError
      leaveSyncUnfinished(s)
      break
    }
  }
  // Deliver persisted messages BEFORE clearing agent_run states so the renderer sees the Bot reply first.
  if (touched.size > 0) {
    const touchedIds = [...touched]
    cb.onConversationsSynced?.(touchedIds, {
      isPresenceSync: syncedEvents.some((event) => event.type === 'conversation.updated')
    })
    cb.emit(touchedIds, appliedMessages)
  }
  dispatchSyncedEvents(syncedEvents, s.accountId, cb)
  if (s.syncUnfinished || !latest) {
    // Also schedules the next try.
    cb.emit([])
    return
  }
  s.realtime.start()
  s.receipts.flush()
  s.outbox.wake({ resetBackoff: true })
  await resumeUnreadHistory(s, client, withAuth, cb, latest)
}

async function runBootstrapCycle(
  s: ActiveChatSession,
  client: ChatSyncClient,
  withAuth: WithSyncAuth,
  cb: ChatSessionRunnerCallbacks
): Promise<void> {
  const boot = await callChatApi(s, withAuth, cb, (auth) => client.listConversations(auth))
  if (!boot.ok || !cb.isCurrent(s) || s.stopped) {
    if (!boot.ok && cb.isCurrent(s) && !s.stopped) {
      leaveSyncUnfinished(s)
      cb.emit([])
    }
    return
  }
  const outcome = await s.store.applyBootstrap(boot.value)
  if (!cb.isCurrent(s) || s.stopped) {
    return
  }
  s.syncUnfinished = false
  cb.onMessageSnapshotsObserved?.(boot.value.latest_messages)
  cb.onConversationsSynced?.(outcome.touchedConversationIds, { isBootstrap: true })
  cb.emit(outcome.touchedConversationIds)
  s.realtime.start()
  s.receipts.flush()
  s.outbox.wake({ resetBackoff: true })
  await resumeUnreadHistory(s, client, withAuth, cb, outcome)
}
