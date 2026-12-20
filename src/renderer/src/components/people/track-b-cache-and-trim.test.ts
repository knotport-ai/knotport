// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type DirectConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  createChatClientCache,
  estimateCachedHistoryBytes,
  MAX_CACHED_HISTORY_BYTES
} from './chat-client-cache'
import { createBoundedDraftsMap, MAX_CONVERSATION_DRAFTS } from './contact-chat-drafts-lru'
import {
  CONVERSATION_RETURN_TO_END_TRIM_MS,
  useConversationReturnToEndTrim
} from './use-conversation-return-to-end-trim'
import {
  chatViewRetention,
  PRESSURE_RETAINED_HIDDEN_CHAT_VIEWS,
  RETAINED_HIDDEN_CHAT_VIEWS
} from '../native-chat/pane/routing/native-chat-view-retention'
import {
  forgetStructuredReadOwner,
  FULL_WINDOW_RELEASED_READ_OWNERS,
  getOrCreateStructuredReadOwner,
  OLDER_RELEASED_READ_OWNER_MAX_BYTES,
  resetStructuredAgentSessionReadOwnersForTests
} from '../native-chat/session/structured/read/structured-agent-session-read-owner-registry'
import type { StructuredAgentSessionReadOwner } from '../native-chat/session/structured/read/structured-agent-session-read-owner-contract'

const PEER = AccountIdSchema.parse('acct_22222222222222222222222222222222')

function convId(n: number) {
  return ConversationIdSchema.parse(`0193a601-2200-7000-9001-${String(n).padStart(12, '0')}`)
}

function makeBigPage(n: number, dataUrlSize: number) {
  const id = convId(n)
  const msg: MessageView = {
    clientId: ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-${String(n).padStart(12, '0')}`),
    serverId: null,
    conversationId: id,
    serverSeq: 1,
    senderId: PEER,
    body: `Conversation ${n}`,
    metadata: {
      attachments: [
        {
          id: `img-${n}`,
          kind: 'image',
          name: 'big.png',
          mimeType: 'image/png',
          dataUrl: `data:image/png;base64,${'A'.repeat(dataUrlSize)}`
        }
      ]
    },
    createdAt: '2026-12-08T12:00:00Z',
    state: 'read',
    failureReason: null
  }
  const conversation: DirectConversationView = {
    id,
    peerAccountId: PEER,
    peerActive: true,
    latestSequence: 1,
    deliveredSequence: 1,
    readSequence: 1,
    peerDeliveredSequence: 1,
    peerReadSequence: 1,
    readOutboxSequence: 1,
    unreadCount: 0,
    lastMessage: msg,
    updatedAt: msg.createdAt
  }
  return { conversation, messages: [msg], hasMore: false, nextBeforeSequence: null }
}

afterEach(() => {
  vi.useRealTimers()
  chatViewRetention.setMemoryPressureLevel('none')
  resetStructuredAgentSessionReadOwnersForTests()
})

describe('Track B cache budgets and inactive trims', () => {
  it('enforces the 24 MiB byte budget on chat-client-cache LRU while protecting active conversations', () => {
    expect(MAX_CACHED_HISTORY_BYTES).toBe(24 * 1024 * 1024)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: byte-budget test exercises cache maps directly without invoking ChatApi transport methods.
    const unusedApi = {} as ChatApi
    const cache = createChatClientCache(
      unusedApi,
      () => 1,
      () => 1,
      { maxHistoryBytes: 250_000 }
    )
    const p1 = makeBigPage(1, 100_000)
    const p2 = makeBigPage(2, 100_000)
    const p3 = makeBigPage(3, 100_000)
    expect(estimateCachedHistoryBytes(p1)).toBeGreaterThan(100_000)

    // Pin conv 1 as active: inserting conv 2 & conv 3 must evict conv 2 (not active conv 1).
    const releaseActive = cache.retainActiveConversation(p1.conversation.id)
    cache.historyCache.set(p1.conversation.id, p1)
    cache.historyCache.set(p2.conversation.id, p2)
    cache.historyCache.set(p3.conversation.id, p3)

    expect(cache.historyCache.has(p1.conversation.id)).toBe(true)
    expect(cache.historyCache.has(p2.conversation.id)).toBe(false)
    expect(cache.historyCache.has(p3.conversation.id)).toBe(true)
    expect(cache.getTotalCachedHistoryBytes()).toBeLessThanOrEqual(250_000)
    releaseActive()
  })

  it('caps ContactChat drafts map at 64 LRU entries', () => {
    const drafts = createBoundedDraftsMap()
    for (let i = 0; i < MAX_CONVERSATION_DRAFTS + 5; i += 1) {
      drafts.set(`chat-${i}`, `draft-${i}`)
    }
    expect(drafts.size).toBe(MAX_CONVERSATION_DRAFTS)
    expect(drafts.has('chat-0')).toBe(false)
    expect(drafts.has(`chat-${MAX_CONVERSATION_DRAFTS + 4}`)).toBe(true)
  })

  it('fires return-to-end trim only after 10s continuous stickToBottom with no Find, selection, or edit', () => {
    vi.useFakeTimers()
    const onTrim = vi.fn()
    const { rerender } = renderHook(
      (props: { stick: boolean; findOpen: boolean; edit: boolean; selection: boolean }) =>
        useConversationReturnToEndTrim({
          hasOlderLoaded: true,
          stickToBottom: props.stick,
          findOpen: props.findOpen,
          selectionMode: props.selection,
          hasActiveEdit: props.edit,
          onTrim
        }),
      { initialProps: { stick: true, findOpen: true, edit: false, selection: false } }
    )

    act(() => {
      vi.advanceTimersByTime(CONVERSATION_RETURN_TO_END_TRIM_MS + 1000)
    })
    expect(onTrim).not.toHaveBeenCalled()

    rerender({ stick: true, findOpen: false, edit: true, selection: false })
    act(() => {
      vi.advanceTimersByTime(CONVERSATION_RETURN_TO_END_TRIM_MS + 1000)
    })
    expect(onTrim).not.toHaveBeenCalled()

    rerender({ stick: true, findOpen: false, edit: false, selection: false })
    act(() => {
      vi.advanceTimersByTime(CONVERSATION_RETURN_TO_END_TRIM_MS - 100)
    })
    expect(onTrim).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(onTrim).toHaveBeenCalledTimes(1)
  })

  it('shrinks RETAINED_HIDDEN_CHAT_VIEWS from 4 to 1 under moderate/critical memory pressure', () => {
    expect(RETAINED_HIDDEN_CHAT_VIEWS).toBe(4)
    expect(PRESSURE_RETAINED_HIDDEN_CHAT_VIEWS).toBe(1)
    const tabs = new Set(['t1', 't2', 't3', 't4', 't5', 't6'])
    for (const id of tabs) {
      chatViewRetention.show('main', [id])
    }
    expect(chatViewRetention.retainedAmong(tabs).split('\n')).toHaveLength(5) // 1 shown + 4 hidden

    chatViewRetention.setMemoryPressureLevel('moderate')
    expect(chatViewRetention.getMaxHiddenViews()).toBe(1)
    expect(chatViewRetention.retainedAmong(tabs).split('\n')).toHaveLength(2) // 1 shown + 1 hidden

    chatViewRetention.setMemoryPressureLevel('none')
    expect(chatViewRetention.getMaxHiddenViews()).toBe(4)
  })

  it('byte-caps older released structured read owners (slots 5-16) at 4 MiB while preserving top 4', () => {
    expect(FULL_WINDOW_RELEASED_READ_OWNERS).toBe(4)
    expect(OLDER_RELEASED_READ_OWNER_MAX_BYTES).toBe(4 * 1024 * 1024)
    const calls: { key: string; bytes: number }[] = []
    for (let i = 1; i <= 6; i += 1) {
      const key = `local:sess-${i}`
      const owner = getOrCreateStructuredReadOwner(key, () => {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: registry test only invokes dispose and trimHistoryToByteBudget on released read owners.
        return {
          dispose: vi.fn(),
          trimHistoryToByteBudget: (bytes: number) => {
            calls.push({ key, bytes })
          }
        } as unknown as StructuredAgentSessionReadOwner
      })
      forgetStructuredReadOwner(key, owner, true)
    }
    // Slots 1 and 2 fell outside the top 4 most recent (3, 4, 5, 6), so only 1 & 2 get 4 MiB byte-capped.
    const cappedKeys = new Set(calls.map((c) => c.key))
    expect(cappedKeys.has('local:sess-1')).toBe(true)
    expect(cappedKeys.has('local:sess-2')).toBe(true)
    expect(cappedKeys.has('local:sess-3')).toBe(false)
    expect(cappedKeys.has('local:sess-6')).toBe(false)
    expect(calls.every((c) => c.bytes === OLDER_RELEASED_READ_OWNER_MAX_BYTES)).toBe(true)
  })
})
