import type { FakeRealtimeSocket } from './chat-service-socket.test-fixture'
import { z } from 'zod'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  type BotId
} from '../../../shared/conversations/chat-view'
import type {
  ConversationSnapshot,
  MessageSnapshot,
  SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import { MentionWire } from '../../../shared/conversations/group-wire'
import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import { FakeChatAgentRuns } from './chat-service-runs.test-fixture'
import {
  AVA,
  BEN,
  CONV_ID,
  makeBotMember,
  makeConversation,
  makeServerMessage
} from './chat-store-test-fixtures'

export const botFor = (accountId: AccountId): BotId =>
  BotIdSchema.parse(accountId === AVA ? 'bot-ava' : 'bot-ben')

export class FakeChatCloud {
  private seq = 0
  private streamSeqByAcct = new Map<string, number>()
  private eventsByAcct = new Map<string, SyncEventSnapshot[]>()
  private messages: MessageSnapshot[] = []
  private cursors = new Map<string, { delivered: number; read: number; readOutbox: number }>([
    [AVA, { delivered: 0, read: 0, readOutbox: 0 }],
    [BEN, { delivered: 0, read: 0, readOutbox: 0 }]
  ])
  private hasConversation: boolean
  private readonly bots = new Map<BotId, ReturnType<typeof makeBotMember>>()
  readonly agentRuns = new FakeChatAgentRuns((target, type, payload) =>
    this.appendEvent(target, type, payload)
  )
  readonly replyPosts: Record<string, unknown>[] = []
  refuseMention = false
  refuseReply = false
  loseReplyAcknowledgement = false
  expireNextSync = false
  readonly sockets = new Map<string, FakeRealtimeSocket>()

  constructor(private readonly kind: 'direct' | 'group' = 'direct') {
    this.hasConversation = kind === 'group'
    if (kind === 'group') {
      for (const accountId of [AVA, BEN]) {
        this.inviteBot(accountId)
      }
    }
  }

  private inviteBot(owner: AccountId) {
    const botId = botFor(owner)
    this.bots.set(botId, makeBotMember(botId, owner, botId, 'active'))
  }

  private snapshotFor(viewer: AccountId): ConversationSnapshot {
    const ava = this.cursors.get(AVA)!
    const ben = this.cursors.get(BEN)!
    const conversation = makeConversation({
      latestSeq: this.seq,
      avaDelivered: ava.delivered,
      avaRead: ava.read,
      avaReadOutbox: ava.readOutbox,
      benDelivered: ben.delivered,
      benRead: ben.read
    })
    conversation.members[1]!.read_outbox_sequence = ben.readOutbox
    return {
      ...conversation,
      kind: this.kind,
      version: 1 + this.seq,
      group_title: this.kind === 'group' ? 'Shared group' : null,
      bot_members: [...this.bots.values()],
      preferences: {
        ...conversation.preferences!,
        account_id: viewer
      }
    }
  }

  private appendEvent(target: AccountId, type: string, payload: Record<string, unknown>): void {
    const next = (this.streamSeqByAcct.get(target) ?? 0) + 1
    this.streamSeqByAcct.set(target, next)
    const event: SyncEventSnapshot = {
      stream_seq: next,
      event_id: `0193a5e2-4f10-7000-8123-${next.toString(16).padStart(12, '0')}`,
      protocol_version: 2,
      type,
      critical: type === 'message.created' || type === 'conversation.created',
      conversation_id: CONV_ID,
      entity_id: CONV_ID,
      entity_version: 1,
      occurred_at: '2026-12-07T22:05:00.000000Z',
      payload
    }
    const list = this.eventsByAcct.get(target) ?? []
    list.push(event)
    this.eventsByAcct.set(target, list)

    const sock = this.sockets.get(target)
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.serverFrame({
        type: 'event',
        stream_seq: next,
        cursor: `cursor:${target}:${next}`,
        event
      })
    }
  }

  private pushMessage(message: MessageSnapshot) {
    this.messages.push(message)
    for (const member of [AVA, BEN]) {
      this.appendEvent(member, 'message.created', {
        message,
        conversation: this.snapshotFor(member)
      })
    }
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const caller = AccountIdSchema.parse(
      String(new Headers(init?.headers).get('authorization')).replace('Bearer ', '')
    )
    const body = init?.body
      ? z.record(z.string(), z.unknown()).parse(JSON.parse(String(init.body)))
      : {}
    const json = (status: number, data: unknown) => Response.json(data, { status })

    if (url.pathname === '/v2/chat/conversations' && method === 'POST') {
      this.hasConversation = true
      return json(201, { conversation: this.snapshotFor(caller) })
    }
    if (url.pathname === '/v2/chat/conversations' && method === 'GET') {
      const head = this.streamSeqByAcct.get(caller) ?? 0
      const latest = this.messages.at(-1)
      return json(200, {
        protocol_version: 2,
        conversations: this.hasConversation ? [this.snapshotFor(caller)] : [],
        latest_messages: this.hasConversation && latest ? [latest] : [],
        next_cursor: `cursor:${caller}:${head}`,
        last_stream_seq: head,
        server_time: '2026-12-07T22:05:00.000000Z'
      })
    }
    if (url.pathname === `/v2/chat/conversations/${CONV_ID}/messages` && method === 'POST') {
      const clientMsgId = ClientMessageIdSchema.parse(String(body.client_message_id))
      const existing = this.messages.find((m) => m.client_message_id === clientMsgId)
      const isReply = body.kind === 'bot_reply'
      if (isReply) {
        this.replyPosts.push(body)
      }
      if (existing) {
        return json(200, { message: existing })
      }
      const mentions = MentionWire.array().parse(body.mentions ?? [])
      const botMention = mentions.find((mention) => mention.kind === 'bot')
      if (botMention && this.refuseMention) {
        return json(403, { error: { code: 'BOT_HOST_UNAVAILABLE' } })
      }
      const run = typeof body.run_id === 'string' ? this.agentRuns.get(body.run_id) : undefined
      if (
        isReply &&
        (!run ||
          run.state !== 'claimed' ||
          run.owner_account_id !== caller ||
          run.lease_token !== body.lease_token ||
          run.bot_id !== body.sender_bot_id ||
          this.refuseReply)
      ) {
        return json(403, { error: { code: 'BOT_HOST_MISMATCH' } })
      }
      this.hasConversation = true
      const msg: MessageSnapshot = {
        ...makeServerMessage(++this.seq, caller, String(body.body)),
        client_message_id: clientMsgId,
        kind: isReply ? 'bot_reply' : 'text',
        sender_kind: isReply ? 'bot' : 'person',
        sender_bot_id: run?.bot_id ?? null,
        metadata: {
          ...z.record(z.string(), z.unknown()).parse(body.metadata ?? {}),
          ...(run && { run_id: run.run_id })
        },
        mentions
      }
      this.pushMessage(msg)
      if (run) {
        run.state = 'completed'
        this.agentRuns.finishRun(run, 'completed', msg.id, null)
      }
      if (botMention?.bot_id === botFor(caller)) {
        if (!this.bots.has(botMention.bot_id) && this.kind === 'direct') {
          this.inviteBot(caller)
          this.pushMessage({
            ...makeServerMessage(++this.seq, caller, 'Bot invited'),
            sender_kind: 'system',
            kind: 'event',
            metadata: { event: 'bot_invited', bot_id: botMention.bot_id, actor_account_id: caller }
          })
        }
        if (this.bots.has(botMention.bot_id)) {
          this.agentRuns.queueRun(caller, botMention.bot_id, msg)
        }
      }
      if (isReply && this.loseReplyAcknowledgement) {
        this.loseReplyAcknowledgement = false
        throw new TypeError('Reply acknowledgement was lost')
      }
      return json(201, { message: msg })
    }
    if (url.pathname.startsWith('/v1/cloud/agent-runs/')) {
      return this.agentRuns.respond(url.pathname, caller, body, json)
    }
    if (url.pathname === `/v2/chat/conversations/${CONV_ID}/messages` && method === 'GET') {
      const before = Number(url.searchParams.get('before_sequence') ?? Number.MAX_SAFE_INTEGER)
      const limit = Number(url.searchParams.get('limit') ?? 50)
      const filtered = this.messages.filter((m) => m.conversation_sequence < before).toReversed()
      const messages = filtered.slice(0, limit)
      return json(200, {
        messages,
        next_before_sequence:
          filtered.length > limit ? messages.at(-1)?.conversation_sequence : null,
        has_more: filtered.length > limit
      })
    }
    if (url.pathname === `/v2/chat/conversations/${CONV_ID}/delivered` && method === 'POST') {
      const c = this.cursors.get(caller)!
      c.delivered = Math.max(c.delivered, Number(body.sequence))
      const cursor = {
        conversation_id: CONV_ID,
        account_id: caller,
        last_delivered_sequence: c.delivered,
        last_read_sequence: c.read
      }
      this.appendEvent(caller, 'delivery_cursor.updated', { cursor })
      return json(200, { cursor })
    }
    if (url.pathname === `/v2/chat/conversations/${CONV_ID}/read` && method === 'POST') {
      const c = this.cursors.get(caller)!
      const seq = Number(body.sequence)
      const prevRead = c.read
      c.delivered = Math.max(c.delivered, seq)
      c.read = Math.max(c.read, seq)
      const cursor = {
        conversation_id: CONV_ID,
        account_id: caller,
        last_delivered_sequence: c.delivered,
        last_read_sequence: c.read
      }
      this.appendEvent(caller, 'read_cursor.updated', { cursor })
      const peer = caller === AVA ? BEN : AVA
      const peerMax = this.messages
        .filter(
          (m) =>
            m.sender_account_id === peer &&
            m.conversation_sequence > prevRead &&
            m.conversation_sequence <= c.read
        )
        .reduce((max, m) => Math.max(max, m.conversation_sequence), 0)
      if (peerMax > 0) {
        const peerCursors = this.cursors.get(peer)!
        if (peerMax > peerCursors.readOutbox) {
          peerCursors.readOutbox = peerMax
          this.appendEvent(peer, 'read_cursor.updated', {
            cursor,
            read_outbox: { conversation_id: CONV_ID, sequence: peerMax }
          })
        }
      }
      return json(200, { cursor })
    }
    if (url.pathname === '/v2/chat/sync' && method === 'GET') {
      if (this.expireNextSync) {
        this.expireNextSync = false
        return json(409, {
          error: { code: 'SYNC_CURSOR_EXPIRED', details: { bootstrap_required: true } }
        })
      }
      const rawCursor = url.searchParams.get('cursor') ?? `cursor:${caller}:0`
      const after = Number(rawCursor.split(':')[2] ?? 0)
      const events = (this.eventsByAcct.get(caller) ?? []).filter((e) => e.stream_seq > after)
      const last = events.at(-1)?.stream_seq ?? after
      return json(200, {
        protocol_version: 2,
        events,
        next_cursor: `cursor:${caller}:${last}`,
        last_stream_seq: last,
        has_more: false,
        server_time: '2026-12-07T22:05:00.000000Z'
      })
    }
    if (url.pathname === '/v2/chat/realtime/ticket' && method === 'POST') {
      return json(201, {
        ticket: `rt_${caller}`,
        device_id: `dev_${caller}`,
        expires_at: '2026-12-07T22:06:00.000000Z'
      })
    }
    return json(404, { error: { code: 'CHAT_ENTITY_NOT_FOUND' } })
  }
}
