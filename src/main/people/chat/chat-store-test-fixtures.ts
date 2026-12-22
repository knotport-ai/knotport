import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import type {
  ConversationSnapshot,
  MessageSnapshot,
  SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import type { DiscussionSnapshot } from '../../../shared/conversations/discussion'
import type {
  DelegationEventSnapshot,
  DelegationSnapshot
} from '../../../shared/conversations/delegation-wire'

export const AVA = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
export const BEN = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
export const CONV_ID = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566')

export function makeConversation(
  overrides: {
    latestSeq?: number
    avaDelivered?: number
    avaRead?: number
    avaReadOutbox?: number
    benDelivered?: number
    benRead?: number
  } = {}
): ConversationSnapshot {
  const latest = overrides.latestSeq ?? 0
  return {
    id: CONV_ID,
    kind: 'direct',
    version: 1,
    created_by_account_id: AVA,
    origin: 'native',
    latest_message_sequence: latest,
    created_at: '2026-12-07T22:00:00.000000Z',
    updated_at: '2026-12-07T22:05:00.000000Z',
    members: [
      {
        account_id: AVA,
        display_name: 'Ava',
        avatar_url: null,
        role: 'member',
        membership_state: 'active',
        version: 1,
        last_delivered_sequence: overrides.avaDelivered ?? 0,
        last_read_sequence: overrides.avaRead ?? 0,
        read_outbox_sequence: overrides.avaReadOutbox ?? 0,
        joined_at: '2026-12-07T22:00:00.000000Z',
        left_at: null
      },
      {
        account_id: BEN,
        display_name: 'Ben',
        avatar_url: null,
        role: 'member',
        membership_state: 'active',
        version: 1,
        last_delivered_sequence: overrides.benDelivered ?? 0,
        last_read_sequence: overrides.benRead ?? 0,
        read_outbox_sequence: 0,
        joined_at: '2026-12-07T22:00:00.000000Z',
        left_at: null
      }
    ],
    preferences: {
      conversation_id: CONV_ID,
      account_id: AVA,
      version: 1,
      pinned_at: null,
      marked_unread_at: null,
      muted_until: null
    }
  }
}

export function makeServerMessage(
  seq: number,
  sender: AccountId,
  body: string,
  clientIdHex = seq.toString(16).padStart(12, '0')
): MessageSnapshot {
  return {
    id: ServerMessageIdSchema.parse(
      `0193a5e1-1b20-7000-9c01-${seq.toString(16).padStart(12, '0')}`
    ),
    client_message_id: ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-${clientIdHex}`),
    conversation_id: CONV_ID,
    conversation_sequence: seq,
    sender_account_id: sender,
    kind: 'text',
    body,
    body_format: 'plain',
    reply_to_message_id: null,
    version: 1,
    created_at: new Date(Date.UTC(2026, 11, 7, 22, 0, seq)).toISOString(),
    edited_at: null,
    deleted_at: null
  }
}

export const makeBotMember = (
  botId: ReturnType<typeof BotIdSchema.parse>,
  owner: AccountId,
  name: string,
  membershipState: 'active' | 'left'
) => ({
  bot_id: botId,
  owner_account_id: owner,
  invited_by_account_id: owner,
  display_name: name,
  avatar_descriptor: {
    source: 'generated',
    style: 'gaze-3d',
    seed: botId,
    renderer_version: null,
    uploaded_asset: null,
    version: 1
  },
  agent_kind: 'claude',
  access_scope: 'participant_conversations' as const,
  mentionable_by: 'members' as const,
  speaking_mode: 'conversation' as const,
  membership_state: membershipState,
  version: membershipState === 'left' ? 2 : 1,
  host_online: true,
  joined_at: '2026-12-09T04:05:10.000000Z',
  left_at: membershipState === 'left' ? '2026-12-09T04:09:00.000000Z' : null
})

export function makeBotDelegation(overrides: Partial<DelegationSnapshot> = {}): DelegationSnapshot {
  return {
    delegation_id: DelegationIdSchema.parse('0193a700-1111-7000-8000-000000000001'),
    conversation_id: CONV_ID,
    origin_message_id: ServerMessageIdSchema.parse('0193a5e1-1b20-7000-9c01-000000000001'),
    client_operation_id: '0193a700-1111-7000-8000-000000000004',
    from_kind: 'bot',
    from_account_id: AVA,
    from_bot_id: BotIdSchema.parse('bot_ava'),
    to_kind: 'bot',
    to_account_id: BEN,
    to_bot_id: BotIdSchema.parse('bot_ben'),
    passed_from_bot_id: null,
    purpose: 'question',
    subject: 'Split the launch budget',
    details: '',
    pass_to_owner: false,
    state: 'requested',
    resume_to: null,
    question_text: null,
    question_asker_kind: null,
    question_asker_id: null,
    result_text: null,
    result_attachment_ids: [],
    decline_reason: null,
    version: 1,
    created_at: '2026-12-07T22:00:01.000000Z',
    updated_at: '2026-12-07T22:00:01.000000Z',
    settled_at: null,
    ...overrides
  }
}

export function makeDiscussion(overrides: Partial<DiscussionSnapshot> = {}): DiscussionSnapshot {
  return {
    thread_id: 'disc_0193a70011117000800000000001',
    topic: 'Split the launch budget',
    phase: 'active',
    pause_reason: null,
    outcome: null,
    turn_count: 0,
    turn_budget: 6,
    max_turns: 20,
    initiator_bot_id: 'bot_ava',
    invitee_bot_id: 'bot_ben',
    next_speaker_bot_id: 'bot_ben',
    last_turn_message_id: null,
    expires_at: '2026-12-08T22:00:01.000000Z',
    version: 1,
    ...overrides
  }
}

/** Turn `turn` of the fixture discussion, as the server stamps it. */
export function makeDiscussionTurn(turn: number, body = `Turn ${turn}`): MessageSnapshot {
  const fromInvitee = turn % 2 === 1
  const delegation = makeBotDelegation()
  return {
    ...makeServerMessage(turn + 1, fromInvitee ? BEN : AVA, body),
    kind: 'bot_reply',
    sender_kind: 'bot',
    sender_bot_id: BotIdSchema.parse(fromInvitee ? 'bot_ben' : 'bot_ava'),
    metadata: {
      thread: {
        version: 1,
        id: makeDiscussion().thread_id,
        title: 'Split the launch budget',
        anchor_message_id: delegation.origin_message_id
      },
      discussion_id: delegation.delegation_id,
      discussion_turn: turn
    }
  }
}

export function makeDelegationEvent(
  delegation: DelegationSnapshot,
  overrides: Partial<DelegationEventSnapshot> = {}
): DelegationEventSnapshot {
  return {
    event_id: '0193a700-1111-7000-8000-000000000005',
    delegation_id: delegation.delegation_id,
    client_operation_id: delegation.client_operation_id,
    actor_kind: 'bot',
    actor_account_id: delegation.from_account_id,
    actor_bot_id: delegation.from_bot_id,
    event_kind: 'created',
    from_state: null,
    to_state: delegation.state,
    payload: {},
    created_at: delegation.created_at,
    ...overrides
  }
}

export function makeSyncEvent(
  streamSeq: number,
  type: string,
  payload: Record<string, unknown>,
  critical = false
): SyncEventSnapshot {
  return {
    stream_seq: streamSeq,
    event_id: `0193a5e2-4f10-7000-8123-${streamSeq.toString(16).padStart(12, '0')}`,
    protocol_version: 2,
    type,
    critical,
    conversation_id: CONV_ID,
    entity_id: CONV_ID,
    entity_version: null,
    occurred_at: '2026-12-07T22:00:01.000000Z',
    payload
  }
}
