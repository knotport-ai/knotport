// Passes what sync events say beyond the chats themselves on to the features that follow it.
import { ConversationIdSchema, type ConversationId } from '../../../shared/conversations/chat-view'
import {
  parseSyncEventPayload,
  type SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import type { ChatSessionRunnerCallbacks } from './chat-session-state'

export function dispatchSyncedEvents(
  events: readonly SyncEventSnapshot[],
  accountId: string,
  cb: ChatSessionRunnerCallbacks
): void {
  dispatchAgentRunSyncEvents(events, cb)
  dispatchDelegationSyncEvents(events, cb)
  dispatchCollaborationChanges(events, accountId, cb)
  dispatchContactRemarkUpdates(events, accountId, cb)
  dispatchJoinRequestChanges(events, cb)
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

/** Once per group: the events carry ids only, and whatever shows the requests reads the list again. */
function dispatchJoinRequestChanges(
  events: readonly SyncEventSnapshot[],
  cb: ChatSessionRunnerCallbacks
): void {
  const arrivals = new Map<ConversationId, boolean>()
  for (const event of events) {
    const arrived = event.type === 'conversation.join_request_created'
    if (!arrived && event.type !== 'conversation.join_request_decided') {
      continue
    }
    const conversationId = ConversationIdSchema.safeParse(
      event.payload.conversation_id ?? event.conversation_id
    )
    if (conversationId.success) {
      arrivals.set(conversationId.data, arrived || arrivals.get(conversationId.data) === true)
    }
  }
  for (const [conversationId, arrived] of arrivals) {
    cb.onJoinRequestsChanged?.({ conversationId, arrived })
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
