// @vitest-environment happy-dom
// An open chat whose contact gets a newer chat: pages and cursors of one never reach the other.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type ChatChangedEvent,
  type ChatHistoryPage,
  type ChatResult,
  type ChatSnapshot,
  type ConversationId,
  type DirectConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { resetChatClientStoreForTest } from './chat-client-store'
import { mergeConversationMessages, mergeOlderMessages } from './chat-conversation-state'
import { useDirectChat } from './use-direct-chat'

const ME = AccountIdSchema.parse('acct_me')
const MAYA = AccountIdSchema.parse('acct_maya')
const A = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const B = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334402')

function message(id: ConversationId, n: number, body: string, place: number | null): MessageView {
  return {
    clientId: ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-${String(n).padStart(12, '0')}`),
    serverId: null,
    conversationId: id,
    serverSeq: place !== null && place > 0 ? place : null,
    ...(place !== null && place < 0 ? { archivedSequence: place } : {}),
    senderId: MAYA,
    body,
    version: 1,
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, n)).toISOString(),
    state: place === null ? 'queued' : place < 0 ? 'local' : 'delivered',
    failureReason: null
  }
}
const conversation = (id: ConversationId): DirectConversationView => ({
  id,
  peerAccountId: MAYA,
  peerActive: true,
  latestSequence: 3,
  deliveredSequence: 3,
  readSequence: 3,
  peerDeliveredSequence: 0,
  peerReadSequence: 0,
  readOutboxSequence: 0,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: '2026-12-11T10:00:00.000Z'
})
const snapshot = (id: ConversationId, revision: number): ChatSnapshot => ({
  status: 'ready',
  accountId: ME,
  reachable: true,
  realtimeConnected: true,
  conversationsByPeer: { [MAYA]: conversation(id) },
  groups: [],
  revision
})
const page = (
  id: ConversationId,
  messages: MessageView[],
  nextBeforeSequence: number | null
): ChatResult<ChatHistoryPage> => ({
  ok: true,
  value: {
    conversation: conversation(id),
    messages,
    nextBeforeSequence,
    hasMore: nextBeforeSequence !== null
  }
})

let emit: (event: ChatChangedEvent) => void = () => {}
const history = vi.fn<ChatApi['history']>()
beforeEach(() => {
  resetChatClientStoreForTest()
  const api: Partial<ChatApi> = {
    snapshot: async () => snapshot(A, 1),
    open: async () => ({ ok: true, value: conversation(A) }),
    history,
    listDelegations: async () => ({ ok: true, value: [] }),
    onChanged: (listener) => {
      emit = listener
      return () => {}
    }
  }
  vi.stubGlobal('api', { chat: api })
})
afterEach(() => {
  cleanup()
  history.mockReset()
  resetChatClientStoreForTest()
  vi.unstubAllGlobals()
})

it('starts over with the newer chat, whose sequences are its own', async () => {
  let answerLate: (result: ChatResult<ChatHistoryPage>) => void = () => {}
  history.mockImplementation(async ({ conversationId, beforeSequence }) => {
    if (conversationId === B) {
      return beforeSequence == null
        ? page(B, [message(B, 11, 'B one', 1), message(B, 12, 'B two', 2)], 1)
        : page(B, [message(B, 1, 'A one', -9), message(B, 2, 'A two', -8)], null)
    }
    if (beforeSequence == null) {
      return page(A, [message(A, 3, 'A three', 3)], 3)
    }
    return beforeSequence === 3
      ? page(A, [message(A, 2, 'A two', 2)], 2)
      : new Promise((resolve) => {
          answerLate = resolve
        })
  })
  const { result } = renderHook(() => useDirectChat(ME, MAYA))
  const bodies = (): string[] => result.current.messages.map(({ body }) => body)
  await waitFor(() => expect(bodies()).toEqual(['A three']))
  act(() => result.current.loadEarlier())
  await waitFor(() => expect(bodies()).toEqual(['A two', 'A three']))
  act(() => result.current.loadEarlier())
  await waitFor(() => expect(result.current.loadingEarlier).toBe(true))

  act(() => emit({ snapshot: snapshot(B, 2), touchedConversationIds: [A, B] }))
  expect(bodies()).not.toContain('A two')
  expect(result.current.loadingEarlier).toBe(false)
  await waitFor(() => expect(bodies()).toEqual(['B one', 'B two']))

  // The page of the older chat that was still on its way.
  await act(async () => answerLate(page(A, [message(A, 1, 'A one', 1)], null)))
  expect(bodies()).toEqual(['B one', 'B two'])
  expect(result.current.hasMore).toBe(true)

  // What the older chat held follows from this one's first message back.
  act(() => result.current.loadEarlier())
  await waitFor(() => expect(bodies()).toEqual(['A one', 'A two', 'B one', 'B two']))
  expect(history).toHaveBeenLastCalledWith({ conversationId: B, beforeSequence: 1 })
  expect(result.current.hasMore).toBe(false)
})

it('shows each message once, by its place, whatever page it came with', () => {
  const older = mergeOlderMessages(new Map(), [
    message(B, 1, 'A one', -9),
    message(B, 2, 'sent to both', -8),
    message(B, 11, 'B one', 1)
  ])
  const merged = mergeConversationMessages(
    older,
    [
      message(B, 11, 'B one', 1),
      message(B, 2, 'sent to both', 2),
      message(B, 22, 'waiting', null),
      message(B, 21, 'just sent', null)
    ],
    [message(B, 2, 'sent to both', -8), message(B, 21, 'just sent', 3)]
  )
  expect(merged.map(({ body }) => body)).toEqual([
    'A one',
    'B one',
    'sent to both',
    'just sent',
    'waiting'
  ])
})

it('merges a long history without comparing every message with every other', () => {
  const many = Array.from({ length: 20_000 }, (_, i) => message(B, i + 1, String(i), i - 20_000))
  let reads = 0
  const tail = new Proxy(many, {
    get: (target, key) => {
      reads += 1
      return Reflect.get(target, key)
    }
  })
  expect(mergeConversationMessages(new Map(), tail, [])).toHaveLength(many.length)
  expect(reads).toBeLessThan(many.length * 10)
})
