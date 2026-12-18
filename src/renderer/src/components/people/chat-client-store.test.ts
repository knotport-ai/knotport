// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import {
  BotIdSchema,
  ConversationIdSchema,
  type ActiveAgentRunView,
  type ChatChangedEvent,
  type ChatSnapshot,
  type DirectConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema, type AccountId } from '../../../../shared/conversations/people'
import { getChatClientStore, resetChatClientStoreForTest } from './chat-client-store'

const ME = AccountIdSchema.parse('acct_e4874ae8546e43cb89a730d57f5b614d')
const MAYA = AccountIdSchema.parse('acct_5d884990581e4edf822a8bc5c99e2dfa')
const THEO = AccountIdSchema.parse('acct_fc47112233445566778899aabbccdde0')
const MAYA_DM = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const THEO_DM = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334402')
const BOT = BotIdSchema.parse('bot_0193a6001122700f')

function directView(
  id: typeof MAYA_DM,
  peer: AccountId,
  latestSequence: number
): DirectConversationView {
  return {
    id,
    peerAccountId: peer,
    peerActive: true,
    botMembers: [],
    latestSequence,
    deliveredSequence: latestSequence,
    readSequence: latestSequence,
    peerDeliveredSequence: latestSequence,
    peerReadSequence: latestSequence,
    readOutboxSequence: 0,
    unreadCount: 0,
    lastMessage: null,
    updatedAt: '2026-12-11T10:00:00.000Z'
  }
}

function run(stepLabel: string): ActiveAgentRunView {
  return {
    runId: 'run-1',
    conversationId: THEO_DM,
    botId: BOT,
    ownerAccountId: ME,
    state: 'working',
    startedAt: 1,
    stepLabel
  }
}

// Each event is built from scratch, as an IPC clone of main's snapshot would be.
function snapshotAt(revision: number, theoSequence: number, theoStep: string): ChatSnapshot {
  return {
    status: 'ready',
    accountId: ME,
    reachable: true,
    realtimeConnected: true,
    conversationsByPeer: {
      [MAYA]: directView(MAYA_DM, MAYA, 4),
      [THEO]: directView(THEO_DM, THEO, theoSequence)
    },
    groups: [],
    activeAgentRunsByConversation: { [THEO_DM]: [run(theoStep)] },
    revision
  }
}

let emit: (event: ChatChangedEvent) => void = () => {}

const refreshBotDirectory = vi.fn(async () => true)
beforeEach(() => {
  refreshBotDirectory.mockClear()
  resetChatClientStoreForTest()
  const pending = () => new Promise<never>(() => {})
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the store under test calls only the methods stubbed here.
  const api = {
    snapshot: pending,
    refreshBotDirectory,
    history: pending,
    groupHistory: pending,
    listDelegations: pending,
    onChanged: (cb: (event: ChatChangedEvent) => void) => {
      emit = cb
      return () => {}
    }
  } as unknown as ChatApi
  ;(window as unknown as { api?: { chat?: ChatApi } }).api = { chat: api }
})

afterEach(() => {
  resetChatClientStoreForTest()
  delete (window as unknown as { api?: unknown }).api
})

describe('chat client store', () => {
  it('scopes directory refreshes to the current account and handles bridge failures', async () => {
    const store = getChatClientStore()
    store.subscribe(() => {})
    emit({ snapshot: snapshotAt(1, 7, 'Reading'), touchedConversationIds: [] })
    expect(await store.refreshBotDirectory(MAYA, true)).toBe(false)
    expect(refreshBotDirectory).not.toHaveBeenCalled()
    expect(await store.refreshBotDirectory(ME, false)).toBe(true)
    expect(refreshBotDirectory).toHaveBeenCalledWith({ expectedAccountId: ME, manual: false })
    refreshBotDirectory.mockRejectedValueOnce(new Error('Unavailable'))
    expect(await store.refreshBotDirectory(ME, true)).toBe(false)
  })

  it('holds an early refresh until the first snapshot names the account', async () => {
    const store = getChatClientStore()
    store.subscribe(() => {})
    const early = store.refreshBotDirectory(ME, true)
    const other = store.refreshBotDirectory(MAYA, false)
    await Promise.resolve()
    expect(refreshBotDirectory).not.toHaveBeenCalled()
    emit({ snapshot: snapshotAt(1, 7, 'Reading'), touchedConversationIds: [] })
    expect(await early).toBe(true)
    expect(await other).toBe(false)
    expect(refreshBotDirectory).toHaveBeenCalledOnce()
    expect(refreshBotDirectory).toHaveBeenCalledWith({ expectedAccountId: ME, manual: true })
  })

  it('gives up on an early refresh when no snapshot arrives in time', async () => {
    vi.useFakeTimers()
    try {
      const store = getChatClientStore()
      store.subscribe(() => {})
      const early = store.refreshBotDirectory(ME, false)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await early).toBe(false)
      expect(refreshBotDirectory).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps an untouched chat’s objects identical when another conversation ticks', () => {
    const store = getChatClientStore()
    store.subscribe(() => {})
    emit({ snapshot: snapshotAt(1, 7, 'Reading'), touchedConversationIds: [THEO_DM] })
    const first = store.getSnapshot()
    const mayaRevision = store.getConversationRevision(MAYA_DM)
    if (first.status !== 'ready') {
      throw new Error('expected a ready snapshot')
    }

    emit({ snapshot: snapshotAt(2, 8, 'Writing'), touchedConversationIds: [THEO_DM] })
    const second = store.getSnapshot()
    if (second.status !== 'ready') {
      throw new Error('expected a ready snapshot')
    }

    expect(second.conversationsByPeer[MAYA]).toBe(first.conversationsByPeer[MAYA])
    expect(second.conversationsByPeer[THEO]).not.toBe(first.conversationsByPeer[THEO])
    expect(second.conversationsByPeer[THEO]?.latestSequence).toBe(8)
    expect(second.activeAgentRunsByConversation?.[THEO_DM]?.[0]?.stepLabel).toBe('Writing')
    expect(store.getConversationRevision(MAYA_DM)).toBe(mayaRevision)
  })
})
