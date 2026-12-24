// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { botReplyReceiptKey } from '../../../../shared/bots/bot-unread-replies'
import { useBotHostReadCatchup } from './use-bot-host-read-catchup'

const { callBotRpc, sharedBotHostOf } = vi.hoisted(() => ({
  callBotRpc: vi.fn(async () => ({ ok: true })),
  sharedBotHostOf: vi.fn((): unknown => null)
}))
vi.mock('@/lib/bot-hosts', () => ({ callBotRpc }))
vi.mock('@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog', () => ({ sharedBotHostOf }))

const bot = makeTestBot()

/** Replies 4 and 5 of five are retained. */
function chat(chatId: string, seenThrough?: number): BotChatTreeChat {
  return {
    chatId,
    title: 'Side',
    origin: 'side',
    live: 'idle',
    lastActiveAt: 50,
    unread: true,
    replyHistory: {
      paneKey: chatId,
      sequence: 5,
      baseline: 0,
      turns: [
        { id: 'reply-4', at: 40 },
        { id: 'reply-5', at: 50 }
      ],
      ...(seenThrough === undefined ? {} : { seenThrough })
    },
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    closed: false
  }
}
function read(row: BotChatTreeChat, sequence: number): void {
  const receipts = { [botReplyReceiptKey(bot.hostId, row.chatId)]: { sequence, at: sequence * 10 } }
  renderHook(() => useBotHostReadCatchup(bot, [row], receipts))
}

afterEach(() => {
  cleanup()
  callBotRpc.mockClear()
  sharedBotHostOf.mockReturnValue(null)
})

it('tells the host once of replies read here before it kept reads, leaving the unseen mark', () => {
  read(chat('earlier'), 4)
  read(chat('earlier'), 4)
  expect(callBotRpc.mock.calls).toEqual([
    [
      { hostId: bot.hostId },
      'bots.chats.seen',
      { sessionIds: [], replies: [{ sessionId: 'earlier', turnId: 'reply-4' }] }
    ]
  ])
})

it('says nothing the host already knows, or of a reply it no longer keeps', () => {
  read(chat('known', 5), 5)
  read(chat('evicted'), 3)
  expect(callBotRpc).not.toHaveBeenCalled()
})

it('never moves the owner’s reads from a teammate’s desktop', () => {
  sharedBotHostOf.mockReturnValue({})
  read(chat('shared'), 5)
  expect(callBotRpc).not.toHaveBeenCalled()
})
