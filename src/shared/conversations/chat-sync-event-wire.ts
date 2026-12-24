// Typed payload parsing for `/v2/chat/sync` and WebSocket `event` frames, preserving forward
// compatibility for unknown event types (`critical == false` ignored, `critical == true` re-bootstraps).
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AccountIdSchema, type AccountId } from './people'
import { BotIdSchema, ConversationIdSchema, type BotId, type ConversationId } from './chat-view'
import {
  AgentRunCanceledPayloadWire,
  AgentRunCompletedPayloadWire,
  AgentRunOfflinePayloadWire,
  AgentRunProgressPayloadWire,
  AgentRunQueuedPayloadWire,
  type AgentRunCanceledPayload,
  type AgentRunCompletedPayload,
  type AgentRunOfflinePayload,
  type AgentRunProgressPayload,
  type AgentRunQueuedPayload
} from './agent-run-wire'
import {
  DelegationSyncEventPayloadWire,
  DiscussionMutationResponseWire,
  type DelegationEventSnapshot,
  type DelegationSnapshot
} from './delegation-wire'
import {
  ConversationCursorWire,
  ConversationPreferencesWire,
  ConversationSnapshotWire,
  MessageSnapshotWire,
  type ConversationCursorSnapshot,
  type ConversationPreferencesSnapshot,
  type ConversationSnapshot,
  type MessageSnapshot,
  type SyncEventSnapshot
} from './chat-core-wire'

const ReadOutboxPayloadWire = lazyZodSchema(() =>
  z.object({
    conversation_id: ConversationIdSchema,
    sequence: z.number().int().min(0)
  })
)

const MembershipLeftPayloadWire = lazyZodSchema(() =>
  z.object({
    conversation_id: ConversationIdSchema,
    account_id: AccountIdSchema,
    membership_state: z.literal('left'),
    removed_bot_ids: z.array(BotIdSchema).optional().default([]),
    version: z.number().int().min(1)
  })
)

const MembershipRemovedPayloadWire = lazyZodSchema(() =>
  z.object({
    conversation_id: ConversationIdSchema,
    account_id: AccountIdSchema,
    membership_state: z.literal('removed'),
    removed_bot_ids: z.array(BotIdSchema).optional(),
    version: z.number().int().min(1)
  })
)

export type ParsedChatSyncEvent =
  | { kind: 'conversation.created'; conversation: ConversationSnapshot }
  | { kind: 'conversation.updated'; conversation: ConversationSnapshot }
  | { kind: 'message.created'; message: MessageSnapshot; conversation: ConversationSnapshot }
  | { kind: 'message.edited'; message: MessageSnapshot; conversation: ConversationSnapshot }
  | { kind: 'message.deleted'; message: MessageSnapshot; conversation: ConversationSnapshot }
  | { kind: 'conversation.preferences_updated'; preferences: ConversationPreferencesSnapshot }
  | { kind: 'delivery_cursor.updated'; cursor: ConversationCursorSnapshot }
  | {
      kind: 'read_cursor.updated'
      cursor: ConversationCursorSnapshot
      readOutbox: { conversation_id: ConversationId; sequence: number } | null
    }
  | {
      kind: 'membership.left'
      conversation_id: ConversationId
      account_id: AccountId
      removed_bot_ids: BotId[]
      version: number
    }
  | {
      kind: 'membership.removed'
      conversation_id: ConversationId
      account_id: AccountId
      removed_bot_ids?: BotId[]
      version: number
    }
  | { kind: 'agent_run.queued'; run: AgentRunQueuedPayload }
  | { kind: 'agent_run.progress'; progress: AgentRunProgressPayload }
  | { kind: 'agent_run.completed'; completed: AgentRunCompletedPayload }
  | { kind: 'agent_run.offline'; offline: AgentRunOfflinePayload }
  | { kind: 'agent_run.canceled'; canceled: AgentRunCanceledPayload }
  | {
      kind: 'delegation.created'
      delegation: DelegationSnapshot
      event: DelegationEventSnapshot
    }
  | {
      kind: 'delegation.updated'
      delegation: DelegationSnapshot
      event: DelegationEventSnapshot
    }
  | { kind: 'discussion.updated'; delegation: DelegationSnapshot }
  | { kind: 'discussion.signoff_policy.updated' }
  | { kind: 'unknown'; type: string; critical: boolean }

export function parseSyncEventPayload(event: SyncEventSnapshot): ParsedChatSyncEvent {
  switch (event.type) {
    case 'conversation.created':
      return {
        kind: 'conversation.created',
        conversation: ConversationSnapshotWire.parse(event.payload.conversation)
      }
    case 'conversation.updated':
      return {
        kind: 'conversation.updated',
        conversation: ConversationSnapshotWire.parse(event.payload.conversation)
      }
    case 'message.created':
    case 'message.edited':
      return {
        kind: event.type,
        message: MessageSnapshotWire.parse(event.payload.message),
        conversation: ConversationSnapshotWire.parse(event.payload.conversation)
      }
    case 'message.deleted':
      return {
        kind: 'message.deleted',
        message: MessageSnapshotWire.parse(event.payload.message),
        conversation: ConversationSnapshotWire.parse(event.payload.conversation)
      }
    case 'conversation.preferences_updated':
      return {
        kind: 'conversation.preferences_updated',
        preferences: ConversationPreferencesWire.parse(event.payload.preferences)
      }
    case 'delivery_cursor.updated':
      return {
        kind: 'delivery_cursor.updated',
        cursor: ConversationCursorWire.parse(event.payload.cursor)
      }
    case 'read_cursor.updated': {
      const cursor = ConversationCursorWire.parse(event.payload.cursor)
      const outbox =
        event.payload.read_outbox !== undefined && event.payload.read_outbox !== null
          ? ReadOutboxPayloadWire.parse(event.payload.read_outbox)
          : null
      return { kind: 'read_cursor.updated', cursor, readOutbox: outbox }
    }
    case 'membership.left': {
      const left = MembershipLeftPayloadWire.parse(event.payload)
      return {
        kind: 'membership.left',
        conversation_id: left.conversation_id,
        account_id: left.account_id,
        removed_bot_ids: left.removed_bot_ids,
        version: left.version
      }
    }
    case 'membership.removed': {
      const removed = MembershipRemovedPayloadWire.parse(event.payload)
      return {
        kind: 'membership.removed',
        conversation_id: removed.conversation_id,
        account_id: removed.account_id,
        ...(removed.removed_bot_ids !== undefined
          ? { removed_bot_ids: removed.removed_bot_ids }
          : {}),
        version: removed.version
      }
    }
    case 'agent_run.queued':
      return { kind: 'agent_run.queued', run: AgentRunQueuedPayloadWire.parse(event.payload) }
    case 'agent_run.progress':
      return {
        kind: 'agent_run.progress',
        progress: AgentRunProgressPayloadWire.parse(event.payload)
      }
    case 'agent_run.completed':
      return {
        kind: 'agent_run.completed',
        completed: AgentRunCompletedPayloadWire.parse(event.payload)
      }
    case 'agent_run.offline':
      return {
        kind: 'agent_run.offline',
        offline: AgentRunOfflinePayloadWire.parse(event.payload)
      }
    case 'agent_run.canceled':
      return {
        kind: 'agent_run.canceled',
        canceled: AgentRunCanceledPayloadWire.parse(event.payload)
      }
    case 'delegation.created': {
      const parsed = DelegationSyncEventPayloadWire.parse(event.payload)
      return {
        kind: 'delegation.created',
        delegation: parsed.delegation,
        event: parsed.event
      }
    }
    case 'delegation.updated': {
      const parsed = DelegationSyncEventPayloadWire.parse(event.payload)
      return {
        kind: 'delegation.updated',
        delegation: parsed.delegation,
        event: parsed.event
      }
    }
    case 'discussion.updated':
      return {
        kind: 'discussion.updated',
        delegation: DiscussionMutationResponseWire.parse(event.payload).delegation
      }
    // Says only that one of this owner's sign-off tiers changed; what shows one reads it again.
    case 'discussion.signoff_policy.updated':
      return { kind: 'discussion.signoff_policy.updated' }
    default:
      return { kind: 'unknown', type: event.type, critical: event.critical }
  }
}

/** Parses one event without throwing: a payload this build cannot read is handled like an event type it
 *  does not know, so one newer value never stops the rest of a sync batch. */
export function parseSyncEventPayloadTolerant(
  event: SyncEventSnapshot,
  onUnparseable?: (failure: { type: string; critical: boolean; issuePaths: string[] }) => void
): ParsedChatSyncEvent {
  try {
    return parseSyncEventPayload(event)
  } catch (error) {
    if (!(error instanceof z.ZodError)) {
      throw error
    }
    // Paths only: issue messages can quote message text.
    onUnparseable?.({
      type: event.type,
      critical: event.critical,
      issuePaths: error.issues.map((issue) => issue.path.map(String).join('.'))
    })
    return { kind: 'unknown', type: event.type, critical: event.critical }
  }
}
