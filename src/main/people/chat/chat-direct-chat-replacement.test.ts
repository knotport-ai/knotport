// The service replaced a direct chat with a newer one: what this computer knows of both, in a real store.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ConversationId,
  type MessageView
} from '../../../shared/conversations/chat-view'
import type {
  ConversationSnapshot,
  MessageSnapshot,
  SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import SyncDatabase from '../../sqlite/sync-database'
import type { SyncAuth } from '../people-sync-client'
import type { WithSyncAuth } from '../people-service'
import { ChatOutbox } from './chat-outbox'
import { ChatStore } from './chat-store'
import {
  AVA,
  BEN,
  makeBotDelegation,
  makeConversation,
  makeDelegationEvent,
  makeServerMessage,
  makeSyncEvent
} from './chat-store-test-fixtures'
import { wrapChatStoreAsSession } from './chat-store.test-fixture'
import { ChatRequestError, chatSyncClient, type ChatSyncClient } from './chat-sync-client'

const chatId = (n: number): ConversationId =>
  ConversationIdSchema.parse(`0193a5e0-7c4b-7000-8a10-00000000000${n}`)
const A = chatId(1)
const B = chatId(2)
const C = chatId(3)
const clientId = (n: number) =>
  ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-${String(n).padStart(12, '0')}`)
const SAME_TIME = '2026-12-07T22:05:00.000000Z'

/** Created one day after the chat before it. */
function chat(
  id: ConversationId,
  change: Partial<ConversationSnapshot> = {}
): ConversationSnapshot {
  const base = makeConversation()
  return {
    ...base,
    id,
    created_at: `2026-12-0${[A, B, C].indexOf(id) + 1}T00:00:00Z`,
    preferences: { ...base.preferences, conversation_id: id },
    ...change
  }
}

/** `n` tells the messages of all chats apart; `seq` counts within one. */
function message(id: ConversationId, seq: number, body: string, n = seq): MessageSnapshot {
  return {
    ...makeServerMessage(seq, BEN, body),
    id: ServerMessageIdSchema.parse(`0193a5e1-1b20-7000-9c01-${String(n).padStart(12, '0')}`),
    client_message_id: clientId(n),
    conversation_id: id
  }
}

const created = (streamSeq: number, conversation: ConversationSnapshot) =>
  makeSyncEvent(streamSeq, 'conversation.created', { conversation }, true)
const sent = (streamSeq: number, conversation: ConversationSnapshot, snapshot: MessageSnapshot) =>
  makeSyncEvent(streamSeq, 'message.created', { conversation, message: snapshot }, true)
const bootstrap = (
  conversations: ConversationSnapshot[],
  latest_messages: MessageSnapshot[] = [],
  last_stream_seq = 10
) => ({
  protocol_version: 2 as const,
  conversations,
  latest_messages,
  next_cursor: `cursor:${last_stream_seq}`,
  last_stream_seq,
  server_time: SAME_TIME
})

function open(path = ':memory:'): ChatStore {
  const store = new ChatStore(AVA, path)
  onTestFinished(() => store.close())
  return store
}

/** Holds A with two messages, as far as `cursor:10`. */
function storeWithA(path?: string): ChatStore {
  const store = open(path)
  store.applyBootstrap(bootstrap([chat(A)]))
  store.applyHistoryPage(A, [message(A, 1, 'old 1'), message(A, 2, 'old 2')], false, null)
  return store
}

const queue = (store: ChatStore, n: number, body: string, id = A): MessageView =>
  store.enqueueOutboxMessage({
    conversationId: id,
    clientId: clientId(n),
    body,
    createdAt: '2026-12-30T00:00:00.000Z'
  })
const shown = (store: ChatStore, id = B): string[] =>
  store.readHistoryPage(id)!.view.messages.map(({ body, state }) => `${body}: ${state}`)
const apply = (store: ChatStore, streamSeq: number, ...events: SyncEventSnapshot[]) =>
  store.applySyncBatch(events, `cursor:${streamSeq}`, streamSeq)

it.each<[string, Partial<ConversationSnapshot>]>([
  ['the message waiting here is newer than it', { updated_at: '2026-12-08T00:00:00Z' }],
  ['both have the same time', { updated_at: SAME_TIME }]
])('asks the service before a newer chat takes over: %s', (_name, times) => {
  const store = storeWithA()
  queue(store, 90, 'written offline')
  const newer = chat(B, { ...times, latest_message_sequence: 1 })
  const hello = { ...message(B, 1, 'hello from B', 50), created_at: '2026-12-31T00:00:00Z' }

  const outcome = apply(store, 12, created(11, newer), sent(12, newer, hello))
  expect(outcome).toMatchObject({ requiresBootstrap: true, touchedConversationIds: [] })
  expect(store.getSyncHead()).toEqual({ cursor: 'cursor:10', streamSeq: 10 })
  expect(store.getConversationByPeer(BEN)?.id).toBe(A)
  expect(shown(store, A)).toHaveLength(3)

  store.applyBootstrap(bootstrap([newer], [hello], 12))
  expect(store.getConversationByPeer(BEN)?.id).toBe(B)
  expect(store.getConversationView(A)).toBeNull()
  expect(shown(store)).toEqual([
    'old 1: local',
    'old 2: local',
    'written offline: queued',
    'hello from B: delivered'
  ])
  expect(store.listOutboxHeads().map(({ convId, body }) => [convId, body])).toEqual([
    [B, 'written offline']
  ])
})

it('applies nothing of a batch that it cannot finish', () => {
  const store = storeWithA()
  const outcome = apply(
    store,
    12,
    sent(11, chat(A, { latest_message_sequence: 3 }), message(A, 3, 'old 3')),
    created(12, chat(B))
  )
  expect(outcome.requiresBootstrap).toBe(true)
  expect(shown(store, A)).toEqual(['old 1: delivered', 'old 2: delivered'])
})

/** B took A's place. */
function storeWithB(path?: string): ChatStore {
  const store = storeWithA(path)
  store.applyBootstrap(bootstrap([chat(B)]))
  store.applyHistoryPage(B, [message(B, 1, 'new 1', 51)], false, null)
  return store
}

it.each([
  ['with the same time', SAME_TIME],
  ['with a later time', '2027-01-01T00:00:00Z']
])('never goes back to the older chat, whose late events still arrive %s', (_name, updated_at) => {
  const store = storeWithB()
  const old = chat(A, { updated_at, latest_message_sequence: 3, version: 9 })

  expect(
    apply(store, 11, makeSyncEvent(11, 'conversation.updated', { conversation: old }))
  ).toEqual(expect.objectContaining({ requiresBootstrap: false }))
  const late = { ...message(A, 3, 'old 3'), created_at: '2027-01-01T00:00:00Z' }
  const outcome = apply(store, 12, sent(12, old, late))
  expect(outcome.touchedConversationIds).toEqual([B])
  // Nothing tells the service that a message of a chat it no longer has arrived.
  expect(outcome.incomingDeliveries).toEqual([])
  expect(outcome.appliedMessages).toMatchObject([{ conversationId: B, serverSeq: null }])
  store.refreshConversationSnapshots([old])
  store.applyBootstrap(bootstrap([old], [], 12))
  store.applyHistoryPage(A, [message(A, 1, 'old 1'), message(A, 2, 'old 2'), late], false, null)

  expect(store.getSyncHead()?.streamSeq).toBe(12)
  expect(store.getConversationByPeer(BEN)?.id).toBe(B)
  expect(store.getConversationView(A)).toBeNull()
  expect(shown(store)).toEqual(['old 1: local', 'old 2: local', 'old 3: local', 'new 1: delivered'])
  expect(store.getConversationByPeer(BEN)).toMatchObject({
    unreadCount: 1,
    latestSequence: 1,
    lastMessage: { body: 'new 1' }
  })
})

it('follows edits, deletions and delegations of the older chat into the newer one', () => {
  const store = storeWithB()
  const old = chat(A)
  const edited = { ...message(A, 1, 'old 1, edited'), version: 2, edited_at: SAME_TIME }
  const deleted = { ...message(A, 2, ''), version: 2, deleted_at: SAME_TIME }
  const delegation = makeBotDelegation({ conversation_id: A })
  const outcome = apply(
    store,
    13,
    makeSyncEvent(11, 'message.edited', { conversation: old, message: edited }),
    makeSyncEvent(12, 'message.deleted', { conversation: old, message: deleted }),
    makeSyncEvent(13, 'delegation.created', { delegation, event: makeDelegationEvent(delegation) })
  )
  expect(outcome.touchedConversationIds).toEqual([B])
  expect(outcome.appliedMessages?.map(({ conversationId }) => conversationId)).toEqual([B, B])
  expect(shown(store)).toEqual(['old 1, edited: local', 'new 1: delivered'])
  expect(store.listDelegations(B)).toHaveLength(1)
})

it('takes the newest of two answers, whichever arrives last', () => {
  const store = open()
  store.upsertConversation(chat(B))
  store.applyBootstrap(bootstrap([chat(A)], [message(A, 1, 'old 1')]))
  expect(store.getConversationByPeer(BEN)?.id).toBe(B)
  expect(shown(store)).toEqual(['old 1: local'])
})

it('keeps the order through a second replacement', () => {
  const store = storeWithB()
  queue(store, 90, 'still waiting', B)
  store.applyBootstrap(bootstrap([chat(C)]))
  store.applyHistoryPage(C, [message(C, 1, 'newest 1', 61)], false, null)
  // Answers that were asked for before either replacement.
  store.applyHistoryPage(A, [message(A, 3, 'old 3')], false, null)
  store.applyHistoryPage(B, [message(B, 2, 'new 2', 52)], false, null)
  expect(shown(store, C)).toEqual([
    'old 1: local',
    'old 2: local',
    'old 3: local',
    'new 1: local',
    'new 2: local',
    'newest 1: delivered',
    'still waiting: queued'
  ])
})

it('keeps every message of two older chats when this computer never saw the one between', () => {
  const folder = mkdtempSync(join(tmpdir(), 'chat-replacement-'))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  const path = join(folder, 'chat.sqlite')
  const store = storeWithA(path)
  // B came and went while this computer was offline: sync names it, and the service has C.
  store.upsertConversation(chat(C), { isCurrent: true, insteadOf: B })
  const middle = [1, 2].map((seq) => message(B, seq, `middle ${seq}`, 50 + seq))
  apply(
    store,
    13,
    sent(11, chat(B), middle[0]!),
    sent(12, chat(B), middle[1]!),
    sent(13, chat(C), message(C, 1, 'newest 1', 61))
  )
  const all = [
    'old 1: local',
    'old 2: local',
    'middle 1: local',
    'middle 2: local',
    'newest 1: delivered'
  ]
  expect(shown(store, C)).toEqual(all)
  store.close()

  const again = open(path)
  expect(shown(again, C)).toEqual(all)
  // Late answers about either chat still find the places of their own messages.
  again.applyHistoryPage(B, middle, false, null)
  again.applyHistoryPage(A, [message(A, 1, 'old 1'), message(A, 3, 'old 3')], false, null)
  expect(shown(again, C)).toEqual(all.toSpliced(2, 0, 'old 3: local'))
})

const AUTH: SyncAuth = { baseUrl: 'http://127.0.0.1:1', accessToken: 'test' }
type Send = Parameters<ChatSyncClient['sendMessage']>[1]

/** An outbox over the real store; each send waits until the test answers it. */
function outboxOver(store: ChatStore) {
  const sends: {
    to: ConversationId
    body: string
    answer: (snapshot: MessageSnapshot) => void
    fail: (error: unknown) => void
  }[] = []
  const sendMessage = vi.fn(
    (_auth: SyncAuth, { conversationId, body }: Send) =>
      new Promise<MessageSnapshot>((answer, fail) => {
        sends.push({ to: conversationId, body, answer, fail })
      })
  )
  const withAuth: WithSyncAuth = async (call) => ({ status: 'ok', value: await call(AUTH) })
  const onTouched = vi.fn()
  const outbox = new ChatOutbox({
    store: wrapChatStoreAsSession(store),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the outbox only sends here.
    client: { sendMessage } as unknown as ChatSyncClient,
    withAuth,
    onTouched,
    onReachable: () => {}
  })
  onTestFinished(() => outbox.stop())
  return { outbox, sends, onTouched }
}
/** Time enough for a send that nothing holds back. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

it('sends a message written in an empty newer chat although the older one still grows', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'chat-replacement-'))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  const path = join(folder, 'chat.sqlite')
  const store = storeWithA(path)
  store.applyBootstrap(bootstrap([chat(B)]))
  queue(store, 90, 'written in the new chat', B)
  const file = new SyncDatabase(path)
  // Places below it are kept for the archive, which still grows.
  expect(file.prepare('SELECT local_order FROM outbox').all()).toEqual([{ local_order: 1 }])
  file.close()
  apply(store, 11, sent(11, chat(A), message(A, 3, 'old 3')))
  expect(shown(store)).toEqual([
    'old 1: local',
    'old 2: local',
    'old 3: local',
    'written in the new chat: queued'
  ])
  expect(store.listOutboxHeads()).toMatchObject([{ convId: B, body: 'written in the new chat' }])

  const { outbox, sends } = outboxOver(store)
  outbox.drain()
  await vi.waitFor(() => expect(sends).toHaveLength(1))
  expect(sends[0]).toMatchObject({ to: B, body: 'written in the new chat' })
  sends[0]!.answer({
    ...message(B, 1, 'written in the new chat', 90),
    sender_account_id: AVA
  })
  await vi.waitFor(() => expect(store.listOutboxHeads()).toEqual([]))
  expect(shown(store).at(-1)).toBe('written in the new chat: sent')
})

/** Sends for real, as far as the request: every message is taken by B. */
function outboxToB(store: ChatStore) {
  const requests: Record<string, unknown>[] = []
  const client = chatSyncClient(async (_url, init) => {
    const request = JSON.parse(String(init?.body))
    requests.push(request)
    const answered = message(B, requests.length + 1, request.body, 89 + requests.length)
    return Response.json({ message: { ...answered, sender_account_id: AVA } })
  })
  const outbox = new ChatOutbox({
    store: wrapChatStoreAsSession(store),
    client,
    withAuth: async (call) => ({ status: 'ok', value: await call(AUTH) }),
    onTouched: () => {},
    onReachable: () => {}
  })
  onTestFinished(() => outbox.stop())
  return { outbox, requests }
}
const quoting = ({ client_message_id: message_id, body }: MessageSnapshot) => ({
  reply_to_message_id: message_id,
  quote: { version: 1, message_id, author_name: 'Ben', snippet: body }
})

it('sends a reply that waited in the older chat with its text only', async () => {
  const store = storeWithA()
  const old = message(A, 1, 'old 1')
  store.enqueueOutboxMessage({
    conversationId: A,
    clientId: clientId(90),
    body: 'about old 1',
    createdAt: '2026-12-30T00:00:00.000Z',
    metadata: { ...quoting(old), note: 'kept' }
  })
  store.applyBootstrap(bootstrap([chat(B)]))
  const { outbox, requests } = outboxToB(store)
  outbox.drain()
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  expect(requests[0]).toMatchObject({ body: 'about old 1', reply_to_message_id: null })
  expect(requests[0]!.metadata).toEqual({ quote: quoting(old).quote, note: 'kept' })
  expect(JSON.stringify(requests[0])).not.toContain(old.id)
})

it('answers a message of the older chat with its text only', async () => {
  const store = storeWithB()
  const { outbox, requests } = outboxToB(store)
  const old = message(A, 1, 'old 1')
  const current = message(B, 1, 'new 1', 51)
  for (const [index, target] of [old, current].entries()) {
    await outbox.enqueue({
      conversationId: B,
      clientId: clientId(90 + index),
      body: `about ${target.body}`,
      metadata: quoting(target)
    })
    await vi.waitFor(() => expect(requests).toHaveLength(index + 1))
  }
  expect(requests[0]).toMatchObject({
    body: 'about old 1',
    reply_to_message_id: null,
    metadata: { quote: { author_name: 'Ben', snippet: 'old 1' } }
  })
  expect(requests[0]!.metadata).not.toHaveProperty('reply_to_message_id')
  expect(JSON.stringify(requests[0])).not.toContain(old.id)
  expect(requests[1]).toMatchObject({ body: 'about new 1', reply_to_message_id: current.id })
})

it('shows a message once when its chat is replaced during the send', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'chat-replacement-'))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  const path = join(folder, 'chat.sqlite')
  const store = storeWithA(path)
  queue(store, 90, 'on its way')
  queue(store, 91, 'behind it')
  const { outbox, sends, onTouched } = outboxOver(store)
  outbox.drain()
  await vi.waitFor(() => expect(sends).toHaveLength(1))

  store.applyBootstrap(bootstrap([chat(B)]))
  outbox.drain()
  await settle()
  // Neither again to B, nor past it: the older send has not ended yet.
  expect(sends.map(({ to, body }) => [to, body])).toEqual([[A, 'on its way']])

  const receipt = { ...message(A, 3, 'on its way', 90), sender_account_id: AVA }
  sends[0]!.answer(receipt)
  await vi.waitFor(() => expect(sends).toHaveLength(2))
  expect(sends[1]).toMatchObject({ to: B, body: 'behind it' })
  expect(onTouched).toHaveBeenLastCalledWith([B])
  sends[1]!.answer({ ...message(B, 1, 'behind it', 91), sender_account_id: AVA })
  await vi.waitFor(() => expect(store.listOutboxHeads()).toEqual([]))
  outbox.stop()
  store.close()

  const again = open(path)
  const next = outboxOver(again)
  next.outbox.drain()
  // The same receipt once more, and the same message as a sync event of the older chat.
  again.acknowledgeSentMessage(receipt)
  apply(again, 11, sent(11, chat(A), receipt))
  await settle()
  expect(next.sends).toEqual([])
  expect(shown(again)).toEqual([
    'old 1: local',
    'old 2: local',
    'on its way: local',
    'behind it: sent'
  ])
})

it('sends a message to the newer chat when the replaced one refused it', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'chat-replacement-'))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  const path = join(folder, 'chat.sqlite')
  const store = storeWithA(path)
  queue(store, 90, 'on its way')
  const { outbox, sends } = outboxOver(store)
  outbox.drain()
  await vi.waitFor(() => expect(sends).toHaveLength(1))
  store.applyBootstrap(bootstrap([chat(B)]))
  sends[0]!.fail(new ChatRequestError(404, 'CHAT_ENTITY_NOT_FOUND', null, false, null))
  await vi.waitFor(() => expect(sends).toHaveLength(2))
  expect(sends[1]).toMatchObject({ to: B, body: 'on its way' })
  sends[1]!.answer({ ...message(B, 1, 'on its way', 90), sender_account_id: AVA })
  await vi.waitFor(() => expect(shown(store)).toContain('on its way: sent'))
  // The older chat had it after all: the newer chat's message stays.
  const copy = { ...message(A, 3, 'on its way', 990), client_message_id: clientId(90) }
  store.acknowledgeSentMessage(copy)
  const all = ['old 1: local', 'old 2: local', 'on its way: sent']
  expect(shown(store)).toEqual(all)

  // Nor does the end of that copy take the newer chat's message with it, here or in an open window.
  const gone = { ...copy, body: '', version: 2, deleted_at: SAME_TIME }
  const removal = { conversation: chat(A), message: gone }
  const outcome = apply(store, 11, makeSyncEvent(11, 'message.deleted', removal))
  expect(outcome.requiresBootstrap).toBe(false)
  expect(outcome.appliedMessages ?? []).toEqual([])
  expect(shown(store)).toEqual(all)
  outbox.stop()
  store.close()
  const again = open(path)
  again.applyHistoryPage(A, [copy], false, null)
  expect(shown(again)).toEqual(all)

  // Both copies are in the archive once a third chat takes over, and still apart.
  again.applyBootstrap(bootstrap([chat(C)], [], 12))
  again.applyHistoryPage(A, [{ ...copy, id: message(A, 3, '', 991).id, version: 3 }], false, null)
  expect(shown(again, C)).toEqual(['old 1: local', 'old 2: local', 'on its way: local'])
  const own = { ...message(B, 1, '', 90), version: 2, deleted_at: SAME_TIME }
  const ended = apply(
    again,
    13,
    makeSyncEvent(13, 'message.deleted', { conversation: chat(B), message: own })
  )
  expect(ended.appliedMessages).toMatchObject([{ clientId: clientId(90) }])
  expect(shown(again, C)).toEqual(['old 1: local', 'old 2: local'])
})

it('does not queue a message again that the older chat confirmed while its send broke off', async () => {
  const store = storeWithA()
  queue(store, 90, 'on its way')
  const { outbox, sends } = outboxOver(store)
  outbox.drain()
  await vi.waitFor(() => expect(sends).toHaveLength(1))
  store.applyBootstrap(bootstrap([chat(B)]))
  apply(
    store,
    11,
    sent(11, chat(A), { ...message(A, 3, 'on its way', 90), sender_account_id: AVA })
  )
  sends[0]!.fail(new Error('socket closed'))
  await settle()
  expect(store.listOutboxHeads()).toEqual([])
  expect(shown(store)).toContain('on its way: local')
})

it('pages a long older chat after the newer one, each message once', () => {
  const store = storeWithA()
  const long = Array.from({ length: 430 }, (_, i) => message(A, i + 1, `old ${i + 1}`))
  store.applyHistoryPage(A, long, false, null)
  queue(store, 900, 'waiting')
  const recent = Array.from({ length: 20 }, (_, i) => ({
    ...message(B, i + 1, `new ${i + 1}`, 500 + i),
    created_at: new Date(Date.UTC(2026, 11, 20, 0, 0, i)).toISOString()
  }))
  store.applyBootstrap(bootstrap([chat(B, { latest_message_sequence: 20 })], [recent[19]!]))
  // The newer chat is not loaded to its start yet, so the older one does not follow it.
  const gap = store.readHistoryPage(B)!
  expect(gap.needsServerFetch).toBe(true)
  expect(gap.view.messages.map(({ body }) => body)).toEqual(['new 20', 'waiting'])
  store.applyHistoryPage(B, recent, false, null)

  const pages: string[][] = []
  let before: number | null = null
  for (;;) {
    const page = store.readHistoryPage(B, { beforeSequence: before })!
    expect(page.needsServerFetch).toBe(false)
    pages.push(page.view.messages.map(({ body }) => body))
    before = page.view.nextBeforeSequence
    expect(page.view.hasMore).toBe(before !== null)
    if (before === null) {
      break
    }
  }
  expect(pages.map((page) => page.length)).toEqual([51, ...Array<number>(8).fill(50)])
  expect(pages[0]!.slice(0, 1)).toEqual(['old 401'])
  expect(pages.toReversed().flat()).toEqual([
    ...long.map(({ body }) => body),
    ...recent.map(({ body }) => body),
    'waiting'
  ])
})

it('pages on when the newer chat fills a page exactly', () => {
  const store = storeWithB()
  const first = store.readHistoryPage(B, { limit: 1 })!.view
  expect(first).toMatchObject({ hasMore: true, messages: [{ body: 'new 1' }] })
  const second = store.readHistoryPage(B, { limit: 5, beforeSequence: first.nextBeforeSequence })!
  expect(second.view).toMatchObject({
    hasMore: false,
    nextBeforeSequence: null,
    messages: [{ body: 'old 1' }, { body: 'old 2' }]
  })
})
