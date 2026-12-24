import { describe, expect, it } from 'vitest'
import {
  advanceCursorBody,
  chatErrorOf,
  isBootstrapRequiredError,
  isTerminalChatSendStatus,
  messageFailureReasonOf,
  openDirectConversationBody,
  parseBootstrapResponse,
  parseChatServiceError,
  parseConversationResponse,
  parseCursorResponse,
  parseHistoryResponse,
  parseMessageReadersResponse,
  parseRealtimeServerFrame,
  parseRealtimeTicketResponse,
  parseSendMessageResponse,
  parseSyncEventPayload,
  parseSyncResponse,
  realtimeConnectFrame,
  realtimeHeartbeatFrame,
  sendMessageBody,
  SyncEventWire
} from './chat-wire'
import { AccountIdSchema } from './people'
import { ClientMessageIdSchema, ConversationIdSchema } from './chat-view'

const AVA = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const BEN = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const CONV_ID = '0193a5e0-7c4b-7000-8a10-112233445566'
const MSG_ID = '0193a5e1-1b20-7000-9c01-aabbccddeeff'
const CLIENT_MSG_ID = '550e8400-e29b-41d4-a716-446655440000'
const OP_ID = '6f9619ff-8b86-d011-b42d-00c04fc964ff'

const conversationFixture = {
  id: CONV_ID,
  kind: 'direct' as const,
  version: 1,
  created_by_account_id: AVA,
  origin: 'native' as const,
  latest_message_sequence: 12,
  created_at: '2026-12-07T22:00:00.000000Z',
  updated_at: '2026-12-07T22:05:10.000000Z',
  members: [
    {
      account_id: AVA,
      display_name: 'Ava',
      avatar_url: 'knotport-avatar://dicebear-js-11.2.0/glass/seedAva?version=1',
      role: 'member' as const,
      membership_state: 'active' as const,
      version: 1,
      last_delivered_sequence: 12,
      last_read_sequence: 12,
      read_outbox_sequence: 11,
      joined_at: '2026-12-07T22:00:00.000000Z',
      left_at: null
    },
    {
      account_id: BEN,
      display_name: 'Ben',
      avatar_url: null,
      role: 'member' as const,
      membership_state: 'active' as const,
      version: 1,
      last_delivered_sequence: 12,
      last_read_sequence: 11,
      read_outbox_sequence: 12,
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

const messageFixture = {
  id: MSG_ID,
  client_message_id: CLIENT_MSG_ID,
  conversation_id: CONV_ID,
  conversation_sequence: 12,
  sender_account_id: AVA,
  kind: 'text' as const,
  body: 'Hello Ben!',
  body_format: 'plain' as const,
  reply_to_message_id: null,
  version: 1,
  created_at: '2026-12-07T22:05:10.000000Z',
  edited_at: null,
  deleted_at: null
}

describe('chat-wire HTTP routes', () => {
  it('parses conversation create/open and bootstrap payloads', () => {
    expect(openDirectConversationBody(OP_ID, BEN)).toEqual({
      client_operation_id: OP_ID,
      kind: 'direct',
      peer_account_id: BEN
    })
    const conv = parseConversationResponse({ conversation: conversationFixture })
    expect(conv.id).toBe(CONV_ID)
    expect(conv.members[0]?.read_outbox_sequence).toBe(11)

    const bootstrap = parseBootstrapResponse({
      protocol_version: 2,
      conversations: [conversationFixture],
      latest_messages: [messageFixture],
      next_cursor: 'v2.payload.sig',
      last_stream_seq: 14,
      server_time: '2026-12-07T22:10:00.000000Z'
    })
    expect(bootstrap.conversations).toHaveLength(1)
    expect(bootstrap.latest_messages[0]?.body).toBe('Hello Ben!')
    expect(bootstrap.next_cursor).toBe('v2.payload.sig')
  })

  it('parses send, history paging, receipts, readers, and ticket responses', () => {
    const clientMsgId = ClientMessageIdSchema.parse(CLIENT_MSG_ID)
    expect(sendMessageBody(clientMsgId, 'Hello Ben!')).toEqual({
      client_message_id: CLIENT_MSG_ID,
      body: 'Hello Ben!',
      body_format: 'plain',
      kind: 'text',
      reply_to_message_id: null
    })
    expect(parseSendMessageResponse({ message: messageFixture }).conversation_sequence).toBe(12)

    const page = parseHistoryResponse({
      messages: [messageFixture],
      next_before_sequence: 12,
      has_more: true
    })
    expect(page.has_more).toBe(true)
    expect(page.next_before_sequence).toBe(12)

    expect(advanceCursorBody(OP_ID, 12)).toEqual({
      client_operation_id: OP_ID,
      sequence: 12
    })
    const cursor = parseCursorResponse({
      cursor: {
        conversation_id: CONV_ID,
        account_id: BEN,
        last_delivered_sequence: 12,
        last_read_sequence: 10
      }
    })
    expect(cursor.last_delivered_sequence).toBe(12)
    expect(cursor.last_read_sequence).toBe(10)

    const readers = parseMessageReadersResponse({
      total: 1,
      readers: [{ account_id: BEN, read_at: '2026-12-07T22:06:12.442109Z' }]
    })
    expect(readers.total).toBe(1)
    expect(readers.readers[0]?.account_id).toBe(BEN)

    const ticket = parseRealtimeTicketResponse({
      ticket: 'knotport_rt_test',
      device_id: 'dev_test',
      expires_at: '2026-12-07T22:12:30.000000Z'
    })
    expect(ticket.device_id).toBe('dev_test')
  })
})

describe('chat-wire sync events and realtime frames', () => {
  it('parses known sync event payloads including author read_outbox watermarks', () => {
    const msgEvent = SyncEventWire.parse({
      stream_seq: 2,
      event_id: '0193a5e2-4f10-7000-8123-fedcba987654',
      protocol_version: 2,
      type: 'message.created',
      critical: true,
      conversation_id: CONV_ID,
      entity_id: MSG_ID,
      entity_version: 1,
      occurred_at: '2026-12-07T22:05:10.000000Z',
      payload: {
        message: messageFixture,
        conversation: conversationFixture
      }
    })
    const parsedMsg = parseSyncEventPayload(msgEvent)
    expect(parsedMsg.kind).toBe('message.created')

    const readAuthorEvent = SyncEventWire.parse({
      stream_seq: 3,
      event_id: '0193a5e2-4f10-7000-8123-fedcba987655',
      protocol_version: 2,
      type: 'read_cursor.updated',
      critical: false,
      conversation_id: CONV_ID,
      entity_id: CONV_ID,
      entity_version: null,
      occurred_at: '2026-12-07T22:06:00.000000Z',
      payload: {
        cursor: {
          conversation_id: CONV_ID,
          account_id: BEN,
          last_delivered_sequence: 12,
          last_read_sequence: 12
        },
        read_outbox: {
          conversation_id: CONV_ID,
          sequence: 12
        }
      }
    })
    const parsedRead = parseSyncEventPayload(readAuthorEvent)
    expect(parsedRead).toEqual({
      kind: 'read_cursor.updated',
      cursor: {
        conversation_id: ConversationIdSchema.parse(CONV_ID),
        account_id: BEN,
        last_delivered_sequence: 12,
        last_read_sequence: 12
      },
      readOutbox: {
        conversation_id: ConversationIdSchema.parse(CONV_ID),
        sequence: 12
      }
    })

    const removedEvent = SyncEventWire.parse({
      stream_seq: 4,
      event_id: '0193a5e2-4f10-7000-8123-fedcba987656',
      protocol_version: 2,
      type: 'membership.removed',
      critical: true,
      conversation_id: CONV_ID,
      entity_id: CONV_ID,
      entity_version: 2,
      occurred_at: '2026-12-07T22:07:00.000000Z',
      payload: {
        conversation_id: CONV_ID,
        account_id: AVA,
        membership_state: 'removed',
        version: 2
      }
    })
    expect(parseSyncEventPayload(removedEvent)).toEqual({
      kind: 'membership.removed',
      conversation_id: ConversationIdSchema.parse(CONV_ID),
      account_id: AVA,
      version: 2
    })
  })

  it('preserves forward compatibility for unknown non-critical and critical sync events', () => {
    const unknown = SyncEventWire.parse({
      stream_seq: 5,
      event_id: '0193a5e2-4f10-7000-8123-fedcba987657',
      protocol_version: 2,
      type: 'reaction.added',
      critical: false,
      conversation_id: CONV_ID,
      entity_id: MSG_ID,
      entity_version: 2,
      occurred_at: '2026-12-07T22:08:00.000000Z',
      payload: { emoji: '+1' }
    })
    expect(parseSyncEventPayload(unknown)).toEqual({
      kind: 'unknown',
      type: 'reaction.added',
      critical: false
    })

    const batch = parseSyncResponse({
      protocol_version: 2,
      events: [unknown],
      next_cursor: 'v2.cursor.5',
      last_stream_seq: 5,
      has_more: false,
      server_time: '2026-12-07T22:08:01.000000Z'
    })
    expect(batch.events).toHaveLength(1)
  })

  it('serializes client frames and parses all realtime server frames', () => {
    expect(JSON.parse(realtimeConnectFrame('dev_1', 'v2.c.s'))).toEqual({
      type: 'connect',
      protocol_version: 2,
      device_id: 'dev_1',
      cursor: 'v2.c.s'
    })
    expect(JSON.parse(realtimeHeartbeatFrame(16))).toEqual({
      type: 'heartbeat',
      last_applied_seq: 16
    })

    const hello = parseRealtimeServerFrame(
      JSON.stringify({
        type: 'hello',
        connection_id: '0193a5e3-0011-7000-9abc-0123456789ab',
        protocol_version: 2,
        heartbeat_interval_ms: 30_000,
        max_frame_bytes: 524_288
      })
    )
    expect(hello.type).toBe('hello')

    const resync = parseRealtimeServerFrame(
      JSON.stringify({ type: 'resync_required', reason: 'SYNC_CURSOR_EXPIRED' })
    )
    expect(resync).toEqual({ type: 'resync_required', reason: 'SYNC_CURSOR_EXPIRED' })

    const err = parseRealtimeServerFrame(
      JSON.stringify({ type: 'error', code: 'INVALID_CONNECT_FRAME' })
    )
    expect(err).toEqual({ type: 'error', code: 'INVALID_CONNECT_FRAME' })
  })
})

describe('chat-wire error envelopes and classification', () => {
  it('names the bots a mention was refused over and skips entries it cannot read', () => {
    const refusal = (failed_bots: unknown) =>
      parseChatServiceError({
        error: { code: 'BOT_NOT_IN_GROUP', message: 'Refused', details: { failed_bots } }
      })
    expect(
      refusal([
        { bot_id: 'bot_a', bot_name: ' Scout ', reason: 'BOT_NOT_IN_GROUP' },
        { bot_id: 'bot_a', bot_name: 'Twice', reason: 'BOT_UNAVAILABLE' },
        { bot_name: 'No id', reason: 'BOT_UNAVAILABLE' },
        'bot_text',
        { bot_id: 'bot_b', bot_name: null, reason: 'BOT_HOST_UNAVAILABLE' },
        { bot_id: 'bot_c', bot_name: 7, reason: 'A_LATER_REASON', extra: true }
      ])
    ).toMatchObject({
      code: 'BOT_NOT_IN_GROUP',
      failedBots: [
        { botId: 'bot_a', name: 'Scout', reason: 'bot-not-in-group' },
        { botId: 'bot_b', name: null, reason: 'bot-host-unavailable' },
        { botId: 'bot_c', name: null, reason: 'bot-unavailable' }
      ]
    })
    for (const unreadable of [undefined, null, 'bot_a', {}, [], [{}]]) {
      expect(refusal(unreadable)).toEqual({
        code: 'BOT_NOT_IN_GROUP',
        message: 'Refused',
        bootstrapRequired: false,
        retryAfterSeconds: null
      })
    }
  })

  it('parses /v2/chat domain errors and service-wide auth/rate-limit errors', () => {
    const expired = parseChatServiceError({
      error: {
        code: 'SYNC_CURSOR_EXPIRED',
        message: 'Cursor expired',
        details: { bootstrap_required: true }
      }
    })
    expect(expired).toEqual({
      code: 'SYNC_CURSOR_EXPIRED',
      message: 'Cursor expired',
      bootstrapRequired: true,
      retryAfterSeconds: null
    })
    expect(isBootstrapRequiredError(409, expired.code, expired.bootstrapRequired)).toBe(true)

    const rateLimited = parseChatServiceError({
      errorCode: 'rate_limited',
      message: 'Slow down',
      retryAfterSeconds: 4
    })
    expect(rateLimited.code).toBe('rate_limited')
    expect(chatErrorOf(429, rateLimited.code, rateLimited.retryAfterSeconds)).toEqual({
      kind: 'rate-limited',
      retryAfterSeconds: 4
    })

    expect(isTerminalChatSendStatus(403)).toBe(true)
    expect(isTerminalChatSendStatus(409)).toBe(true)
    expect(isTerminalChatSendStatus(413)).toBe(true)
    expect(isTerminalChatSendStatus(401)).toBe(false)
    expect(isTerminalChatSendStatus(429)).toBe(false)
    expect(isTerminalChatSendStatus(503)).toBe(false)

    expect(messageFailureReasonOf(403, 'CHAT_BLOCKED')).toBe('blocked')
    expect(messageFailureReasonOf(403, 'CHAT_FORBIDDEN')).toBe('not-contact')
    expect(messageFailureReasonOf(403, 'NOT_A_CONTACT')).toBe('not-contact')
    expect(messageFailureReasonOf(403, 'DEVICE_PENDING_REVIEW')).toBe('device-pending-review')
    expect(messageFailureReasonOf(403, 'device_pending_review')).toBe('device-pending-review')
    expect(messageFailureReasonOf(403, null)).toBe('forbidden')
    expect(messageFailureReasonOf(403, 'UNKNOWN_FORBIDDEN_REASON')).toBe('forbidden')
    expect(messageFailureReasonOf(409, 'CHAT_PEER_UNAVAILABLE')).toBe('peer-unavailable')
    expect(messageFailureReasonOf(413, 'MESSAGE_TOO_LARGE')).toBe('too-large')

    const pendingReview = parseChatServiceError({
      errorCode: 'DEVICE_PENDING_REVIEW',
      error: { code: 'DEVICE_PENDING_REVIEW', message: 'Device requires approval' }
    })
    expect(pendingReview.code).toBe('DEVICE_PENDING_REVIEW')
    expect(chatErrorOf(403, 'BOT_OWNERSHIP_FORBIDDEN', null)).toEqual({
      kind: 'refused',
      reason: 'bot-ownership-forbidden'
    })
    expect(chatErrorOf(404, 'BOT_NOT_FOUND', null)).toEqual({
      kind: 'refused',
      reason: 'bot-not-registered'
    })
    expect(chatErrorOf(403, pendingReview.code, pendingReview.retryAfterSeconds)).toEqual({
      kind: 'refused',
      reason: 'device-pending-review'
    })
  })
})
