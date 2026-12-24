// HTTP/WebSocket sync and bootstrap execution for an `ActiveChatSession`.
import type { ConversationId, MessageView } from '../../../shared/conversations/chat-view'
import {
  isBootstrapRequiredError,
  parseSyncEventPayload,
  type SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import type { WithSyncAuth } from '../people-service'
import {
  callChatApi,
  emitHydratedFromStoreIfNeeded,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks
} from './chat-session-state'
import { resumeUnreadHistory } from './chat-unread-history'
import type { SyncApplyOutcome } from './chat-store-sync'
import { ChatRequestError, type ChatSyncClient } from './chat-sync-client'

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
    return runChatSyncCycle(s, client, withAuth, cb, true)
  }
  if (outcome.touchedConversationIds.length > 0) {
    cb.onConversationsSynced?.(outcome.touchedConversationIds, {
      isPresenceSync: event.type === 'conversation.updated'
    })
    cb.emit(outcome.touchedConversationIds, outcome.appliedMessages)
  }
  dispatchAgentRunSyncEvents([event], cb)
  dispatchDelegationSyncEvents([event], cb)
  dispatchCollaborationChanges([event], s.accountId, cb)
  dispatchContactRemarkUpdates([event], s.accountId, cb)
  s.receipts.flush()
}

/** Everything a group's members could open, for the account that just left or was removed. */
const LOST_GROUP_COLLECTIONS = ['spaces', 'files', 'documents', 'shares', 'activity']

function dispatchCollaborationChanges(
  events: readonly SyncEventSnapshot[],
  accountId: string,
  cb: ChatSessionRunnerCallbacks
): void {
  for (const event of events) {
    if (event.type === 'collaboration.changed') {
      cb.onCollaborationChanged?.(accountId, event.payload.collections)
    } else if (
      (event.type === 'membership.left' || event.type === 'membership.removed') &&
      event.payload.account_id === accountId
    ) {
      // Leaving through the chat's own member list announces no collaboration change.
      cb.onCollaborationChanged?.(accountId, LOST_GROUP_COLLECTIONS)
    }
  }
}

/** Once per batch: the event names a contact but not the remark, so one contact list covers them all. */
function dispatchContactRemarkUpdates(
  events: readonly SyncEventSnapshot[],
  accountId: string,
  cb: ChatSessionRunnerCallbacks
): void {
  if (events.some((event) => event.type === 'contact.remark_updated')) {
    cb.onContactRemarkUpdated?.(accountId)
  }
}

function dispatchAgentRunSyncEvents(
  events: readonly SyncEventSnapshot[],
  cb: ChatSessionRunnerCallbacks
): void {
  if (!cb.onAgentRunEvent) {
    return
  }
  for (const event of events) {
    if (!event.type.startsWith('agent_run.')) {
      continue
    }
    try {
      const parsed = parseSyncEventPayload(event)
      if (parsed.kind.startsWith('agent_run.')) {
        cb.onAgentRunEvent(parsed)
      }
    } catch {
      // Malformed non-critical agent_run event is ignored.
    }
  }
}

function dispatchDelegationSyncEvents(
  events: readonly SyncEventSnapshot[],
  cb: ChatSessionRunnerCallbacks
): void {
  if (!cb.onDelegationEvent) {
    return
  }
  for (const event of events) {
    if (!event.type.startsWith('delegation.') && !event.type.startsWith('discussion.')) {
      continue
    }
    try {
      const parsed = parseSyncEventPayload(event)
      if (
        parsed.kind === 'delegation.created' ||
        parsed.kind === 'delegation.updated' ||
        parsed.kind === 'discussion.updated' ||
        parsed.kind === 'discussion.signoff_policy.updated'
      ) {
        cb.onDelegationEvent(parsed)
      }
    } catch {
      // Malformed delegation event is ignored.
    }
  }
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
  let latest: SyncApplyOutcome
  const touched = new Set<ConversationId>()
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
      const reached = error instanceof ChatRequestError
      if (!reached) {
        s.pollFailures += 1
      }
      if (s.reachable !== reached) {
        s.reachable = reached
        cb.emit([])
      }
      return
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
  if (syncedEvents.length > 0) {
    dispatchAgentRunSyncEvents(syncedEvents, cb)
    dispatchDelegationSyncEvents(syncedEvents, cb)
    dispatchCollaborationChanges(syncedEvents, s.accountId, cb)
    dispatchContactRemarkUpdates(syncedEvents, s.accountId, cb)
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
    if (!boot.ok && boot.error.kind === 'unreachable') {
      s.pollFailures += 1
    }
    return
  }
  const outcome = await s.store.applyBootstrap(boot.value)
  if (!cb.isCurrent(s) || s.stopped) {
    return
  }
  cb.onMessageSnapshotsObserved?.(boot.value.latest_messages)
  cb.onConversationsSynced?.(outcome.touchedConversationIds, { isBootstrap: true })
  cb.emit(outcome.touchedConversationIds)
  s.realtime.start()
  s.receipts.flush()
  s.outbox.wake({ resetBackoff: true })
  await resumeUnreadHistory(s, client, withAuth, cb, outcome)
}
