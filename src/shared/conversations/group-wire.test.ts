import { describe, expect, it } from 'vitest'
import { AccountIdSchema } from './people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from './chat-view'
import {
  addGroupMembersBody,
  ConversationSnapshotWire,
  createGroupConversationBody,
  createGroupInviteBody,
  importGroupHistoryBody,
  inviteGroupBotBody,
  MessageSnapshotWire,
  messageFailureReasonOf,
  parseGroupBotMutationResponse,
  parseGroupInvitePreviewResponse,
  parseGroupInviteResponse,
  parseImportGroupHistoryResponse,
  parseRemoveGroupMemberResponse,
  parseSyncEventPayload,
  sendMessageBody,
  SyncEventWire,
  transferGroupOwnerBody,
  updateGroupBotBody,
  updateGroupConversationBody
} from './chat-wire'

const SHU = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const LIN = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455')
const MSG_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff')
const CLIENT_MSG_ID = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440000')
const OP_ID = '6f9619ff-8b86-d011-b42d-00c04fc964ff'
const BOT_ID = BotIdSchema.parse('bot_remember_anything')

const SAMPLE_BOT_MEMBER = {
  bot_id: BOT_ID,
  owner_account_id: SHU,
  invited_by_account_id: SHU,
  display_name: 'Remember anything',
  avatar_descriptor: {
    source: 'generated',
    style: 'gaze-3d',
    seed: 'remember-seed',
    renderer_version: 'dicebear-js-11.2.0',
    uploaded_asset: null,
    version: 1
  },
  agent_kind: 'claude',
  access_scope: 'participant_conversations' as const,
  mentionable_by: 'members' as const,
  speaking_mode: 'conversation' as const,
  membership_state: 'active' as const,
  version: 1,
  host_online: true,
  joined_at: '2026-12-07T22:00:00.000000Z',
  left_at: null
}

const SAMPLE_GROUP_SNAPSHOT = {
  id: CONV_ID,
  kind: 'group' as const,
  version: 2,
  created_by_account_id: SHU,
  origin: 'native' as const,
  group_title: 'Release planning',
  group_avatar_asset: null,
  speaking_mode: 'when_mentioned' as const,
  closed_at: null,
  closed_by_account_id: null,
  history_import_completed_at: null,
  latest_message_sequence: 4,
  created_at: '2026-12-07T22:00:00.000000Z',
  updated_at: '2026-12-07T22:04:00.000000Z',
  members: [
    {
      account_id: SHU,
      display_name: 'Shu',
      avatar_url: null,
      role: 'owner' as const,
      membership_state: 'active' as const,
      version: 1,
      last_delivered_sequence: 4,
      last_read_sequence: 4,
      read_outbox_sequence: 0,
      joined_at: '2026-12-07T22:00:00.000000Z',
      left_at: null
    }
  ],
  bot_members: [SAMPLE_BOT_MEMBER],
  preferences: {
    conversation_id: CONV_ID,
    account_id: SHU,
    version: 1,
    pinned_at: null,
    marked_unread_at: null,
    muted_until: null
  }
}

describe('group-wire codecs', () => {
  it('parses unified group snapshots and direct snapshots with bot_members', () => {
    const parsedGroup = ConversationSnapshotWire.parse(SAMPLE_GROUP_SNAPSHOT)
    expect(parsedGroup.kind).toBe('group')
    expect(parsedGroup.group_title).toBe('Release planning')
    expect(parsedGroup.bot_members).toHaveLength(1)
    expect(parsedGroup.bot_members?.[0]?.bot_id).toBe(BOT_ID)

    const parsedDirect = ConversationSnapshotWire.parse({
      ...SAMPLE_GROUP_SNAPSHOT,
      kind: 'direct',
      group_title: null
    })
    expect(parsedDirect.kind).toBe('direct')
    expect(parsedDirect.bot_members).toHaveLength(1)
  })

  it('builds and validates group creation, update, member, invite, and bot payloads', () => {
    const created = createGroupConversationBody({
      clientOperationId: OP_ID,
      conversationId: CONV_ID,
      groupTitle: '  Release planning  ',
      speakingMode: 'join_in',
      memberAccountIds: [],
      botMembers: [{ bot_id: BOT_ID, mentionable_by: 'members', speaking_mode: 'conversation' }]
    })
    expect(created).toEqual({
      client_operation_id: OP_ID,
      kind: 'group',
      conversation_id: CONV_ID,
      group_title: 'Release planning',
      group_avatar_asset: null,
      speaking_mode: 'join_in',
      origin: 'native',
      expect_history_import: false,
      member_account_ids: [],
      bot_members: [{ bot_id: BOT_ID, mentionable_by: 'members', speaking_mode: 'conversation' }]
    })

    expect(() =>
      createGroupConversationBody({ clientOperationId: OP_ID, groupTitle: '   ' })
    ).toThrow()
    expect(() =>
      createGroupConversationBody({ clientOperationId: OP_ID, groupTitle: 'x'.repeat(81) })
    ).toThrow()

    expect(
      updateGroupConversationBody({
        clientOperationId: OP_ID,
        groupTitle: 'Ship room',
        speakingMode: 'muted'
      })
    ).toEqual({
      client_operation_id: OP_ID,
      group_title: 'Ship room',
      speaking_mode: 'muted'
    })

    expect(addGroupMembersBody(OP_ID, [LIN])).toEqual({
      client_operation_id: OP_ID,
      member_account_ids: [LIN]
    })

    expect(transferGroupOwnerBody({ clientOperationId: OP_ID, accountId: LIN })).toEqual({
      client_operation_id: OP_ID,
      account_id: LIN,
      role: 'owner'
    })

    expect(
      inviteGroupBotBody({
        clientOperationId: OP_ID,
        botId: BOT_ID,
        mentionableBy: 'owner'
      })
    ).toEqual({
      client_operation_id: OP_ID,
      bot_id: BOT_ID,
      mentionable_by: 'owner'
    })

    expect(updateGroupBotBody({ speakingMode: 'muted' })).toEqual({
      speaking_mode: 'muted'
    })

    expect(createGroupInviteBody({ expiresInSeconds: 3600, maxUses: 10 })).toEqual({
      expires_in_seconds: 3600,
      max_uses: 10
    })
  })

  it('parses extended MessageSnapshot with sender_kind, mentions, and metadata', () => {
    const parsed = MessageSnapshotWire.parse({
      id: MSG_ID,
      client_message_id: CLIENT_MSG_ID,
      conversation_id: CONV_ID,
      conversation_sequence: 1,
      sender_account_id: SHU,
      sender_kind: 'bot',
      sender_bot_id: BOT_ID,
      kind: 'bot_reply',
      body: 'Summary ready.',
      body_format: 'plain',
      reply_to_message_id: null,
      mentions: [{ kind: 'person', account_id: LIN, label: 'Lin' }],
      metadata: { answers_message_id: MSG_ID },
      version: 1,
      created_at: '2026-12-07T22:00:05.000000Z',
      edited_at: null,
      deleted_at: null
    })
    expect(parsed.sender_kind).toBe('bot')
    expect(parsed.sender_bot_id).toBe(BOT_ID)
    expect(parsed.mentions).toEqual([{ kind: 'person', account_id: LIN, label: 'Lin' }])

    const outbound = sendMessageBody(CLIENT_MSG_ID, 'Hello @Remember anything', null, {
      mentions: [{ kind: 'bot', bot_id: BOT_ID, label: 'Remember anything' }]
    })
    expect(outbound.mentions).toEqual([{ kind: 'bot', bot_id: BOT_ID, label: 'Remember anything' }])
  })

  it('parses group mutation responses, history import, and Phase 4 sync events', () => {
    const importBody = importGroupHistoryBody({
      clientOperationId: OP_ID,
      finalize: true,
      messages: [
        {
          clientMessageId: CLIENT_MSG_ID,
          senderKind: 'person',
          kind: 'text',
          body: 'Imported line',
          originalCreatedAt: '2026-12-01T10:00:00.000000Z'
        }
      ]
    })
    expect(importBody.finalize).toBe(true)
    expect(importBody.messages).toHaveLength(1)

    const importRes = parseImportGroupHistoryResponse({
      conversation: SAMPLE_GROUP_SNAPSHOT,
      imported_count: 1,
      duplicate_count: 0,
      latest_message_sequence: 1,
      finalized: true,
      history_import_completed_at: '2026-12-07T22:05:00.000000Z'
    })
    expect(importRes.finalized).toBe(true)

    const removedRes = parseRemoveGroupMemberResponse({
      conversation_id: CONV_ID,
      account_id: LIN,
      membership_state: 'left',
      removed_bot_ids: [BOT_ID],
      conversation: null
    })
    expect(removedRes.removed_bot_ids).toEqual([BOT_ID])

    const botMutRes = parseGroupBotMutationResponse({
      bot_member: SAMPLE_BOT_MEMBER,
      conversation: SAMPLE_GROUP_SNAPSHOT
    })
    expect(botMutRes.bot_member.bot_id).toBe(BOT_ID)

    const invite = parseGroupInviteResponse({
      invite: {
        invite_id: 'inv_1',
        conversation_id: CONV_ID,
        token: 'tok_abc',
        created_by_account_id: SHU,
        created_at: '2026-12-07T22:00:00.000000Z'
      }
    })
    expect(invite.token).toBe('tok_abc')

    const preview = parseGroupInvitePreviewResponse({
      invite: {
        invite_id: 'inv_1',
        conversation_id: CONV_ID,
        group_title: 'Release planning',
        member_count: 2,
        bot_count: 1
      }
    })
    expect(preview.group_title).toBe('Release planning')

    const updatedEvent = SyncEventWire.parse({
      stream_seq: 10,
      event_id: OP_ID,
      protocol_version: 2,
      type: 'conversation.updated',
      critical: false,
      conversation_id: CONV_ID,
      entity_id: CONV_ID,
      entity_version: 2,
      occurred_at: '2026-12-07T22:04:00.000000Z',
      payload: { conversation: SAMPLE_GROUP_SNAPSHOT }
    })
    const parsedUpdated = parseSyncEventPayload(updatedEvent)
    expect(parsedUpdated.kind).toBe('conversation.updated')

    const leftEvent = SyncEventWire.parse({
      stream_seq: 11,
      event_id: OP_ID,
      protocol_version: 2,
      type: 'membership.left',
      critical: false,
      conversation_id: CONV_ID,
      entity_id: LIN,
      entity_version: 2,
      occurred_at: '2026-12-07T22:05:00.000000Z',
      payload: {
        conversation_id: CONV_ID,
        account_id: LIN,
        membership_state: 'left',
        removed_bot_ids: [BOT_ID],
        version: 2
      }
    })
    const parsedLeft = parseSyncEventPayload(leftEvent)
    expect(parsedLeft.kind).toBe('membership.left')
    if (parsedLeft.kind === 'membership.left') {
      expect(parsedLeft.removed_bot_ids).toEqual([BOT_ID])
    }

    expect(messageFailureReasonOf(409, 'CONVERSATION_CLOSED')).toBe('closed')
    expect(messageFailureReasonOf(403, 'BOT_NOT_IN_GROUP')).toBe('bot-not-in-group')
    expect(messageFailureReasonOf(403, 'BOT_MENTION_OWNER_ONLY')).toBe('bot-mention-owner-only')
  })
})
