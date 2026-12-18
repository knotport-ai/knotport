import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import type { BotIdSchema } from '../../../shared/conversations/chat-view'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import type { ConversationSnapshot, MessageSnapshot } from '../../../shared/conversations/chat-wire'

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
