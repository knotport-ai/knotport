// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { emitAgentSubjectReads } from '@/attention/agent-subject-read-actions'
import { structuredAttentionReadObservation } from '@/components/native-chat/session/attention/structured-attention-read-observation'
import { EMPTY_STRUCTURED_AGENT_SESSION } from '../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { countBotReplies } from '../../../../shared/bots/bot-unread-replies'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { useBotReplyReceipts } from './use-bot-reply-receipts'

function switchProfile(activeProfileId: string): void {
  useAppStore.setState({
    knotportProfileAuthStatus: {
      activeProfileId,
      configured: true,
      state: 'local',
      persistence: 'none'
    }
  })
}
const bot = makeTestBot()
const sessionId = 'chat-one'
const paneKey = chatPaneKey(sessionId)
function tree(sequence: number): BotChatTreeChat[] {
  const turns = Array.from({ length: Math.min(sequence, 2) }, (_, i) => {
    const n = Math.max(0, sequence - 2) + i + 1
    return { id: `reply-${n}`, at: n * 10 }
  })
  return [
    {
      chatId: sessionId,
      title: 'Side',
      origin: 'side',
      live: 'idle',
      lastActiveAt: sequence * 10,
      unread: true,
      replyHistory: { paneKey, sequence, turns },
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0,
      closed: false
    }
  ]
}
function observe(n: number): void {
  const observedCursor = { epoch: 'epoch', sequence: 717 }
  const observation = structuredAttentionReadObservation({
    ...EMPTY_STRUCTURED_AGENT_SESSION,
    cursor: observedCursor,
    items: [
      {
        itemId: 'journal-turn',
        revision: 1,
        sequence: 700,
        observedAt: n * 10,
        turnScope: { kind: 'thread' },
        body: {
          kind: 'turn',
          turnId: `reply-${n}`,
          state: 'completed',
          outcome: 'success',
          completedAt: n * 10
        }
      }
    ]
  })
  expect(observation.observedTurnId).toBe(`reply-${n}`)
  emitAgentSubjectReads(
    [paneKey],
    [
      {
        subjectKey: paneKey,
        structured: { sessionId, target: { kind: 'local' }, observedCursor, ...observation }
      }
    ]
  )
}
function mount(sequence: number) {
  return renderHook(
    ({ chats }) => countBotReplies(bot.hostId, chats, useBotReplyReceipts(bot, chats)),
    { initialProps: { chats: tree(sequence) } }
  )
}
afterEach(() => {
  cleanup()
  localStorage.clear()
  useAppStore.setState({ knotportProfileAuthStatus: null })
})

it('reconciles the observed second reply when a stale tree catches up without another read', () => {
  const { result, rerender } = mount(1)
  expect(result.current).toBe(1)
  act(() => observe(2))
  rerender({ chats: tree(2) })
  expect(result.current).toBe(0)
  rerender({ chats: tree(3) })
  expect(result.current).toBe(1)
})
it('keeps reply two unread when only reply one was observed even though both were cached', () => {
  const { result, rerender } = mount(2)
  act(() => observe(1))
  expect(result.current).toBe(1)
  rerender({ chats: tree(2) })
  expect(result.current).toBe(1)
})
it('maps the retained tail to cumulative reply positions and never regresses on a stale read', () => {
  const { result } = mount(1125)
  act(() => observe(1124))
  expect(result.current).toBe(1)
  act(() => observe(1125))
  act(() => observe(1124))
  expect(result.current).toBe(0)
})
it('does not transfer a pending read to another viewer', () => {
  switchProfile('first')
  const { result, rerender } = mount(1)
  act(() => observe(2))
  act(() => switchProfile('second'))
  expect(useAppStore.getState().knotportProfileAuthStatus?.activeProfileId).toBe('second')
  expect(result.current).toBe(1)
  rerender({ chats: tree(2) })
  expect(result.current).toBe(2)
})

it('does not clear a newer legacy completion with an earlier observed timestamp', () => {
  const chat = tree(2)[0]!
  const chats = [{ ...chat, replyHistory: undefined, turnDone: { paneKey, at: 20 } }]
  const { result } = renderHook(() =>
    countBotReplies(bot.hostId, chats, useBotReplyReceipts(bot, chats))
  )
  act(() => observe(1))
  expect(result.current).toBe(1)
  act(() => observe(2))
  expect(result.current).toBe(0)
})
