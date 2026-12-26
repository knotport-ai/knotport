// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { createActivityInboxSelection } from '@/components/activity/inbox/activity-inbox-selection'
import { useActivityInboxActions } from '@/components/activity/inbox/use-activity-inbox-actions'
import type { ActivityInboxEntry } from '@/components/activity/inbox/activity-inbox-entries'
import { createActivityThreadActions } from '@/components/activity/thread-list/activity-thread-actions'
import {
  makeTerminalTab,
  makeWorktree
} from '@/components/activity/threads/activity-thread-projection.test-fixture'
import {
  emitAgentSubjectReads,
  registerAgentSubjectReadCapture
} from '@/attention/agent-subject-read-actions'
import { structuredAttentionReadObservation } from '@/components/native-chat/session/attention/structured-attention-read-observation'
import { EMPTY_STRUCTURED_AGENT_SESSION } from '../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  botReplyReceiptKey,
  hasQuietBotActivity,
  unreadBotChat
} from '../../../../shared/bots/bot-unread-replies'
import { countBotReplies } from '../../../../shared/bots/bot-unread-replies.test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import {
  boundary,
  replyTurnRows,
  say,
  think,
  tool
} from '../../../../shared/agent-session/requests/structured-visible-reply.test-fixture'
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
      replyHistory: { paneKey, sequence, baseline: 0, turns },
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0,
      closed: false
    }
  ]
}
function observe(n: number, newer?: 'running' | 'waiting' | 'failed'): void {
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
      },
      {
        itemId: 'shown-answer',
        revision: 3,
        sequence: 701,
        observedAt: n * 10,
        turnScope: { kind: 'turn', turnItemId: 'journal-turn' },
        body: {
          kind: 'message',
          role: 'assistant',
          blocks: [{ type: 'text', text: 'Visible answer' }]
        }
      },
      ...(newer ? laterTurn(newer, n) : [])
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
function laterTurn(newer: 'running' | 'waiting' | 'failed', n: number): AgentJournalRenderItem[] {
  return [
    {
      itemId: 'next-turn',
      revision: 1,
      sequence: 702,
      observedAt: n * 10 + 5,
      body:
        newer === 'failed'
          ? { kind: 'turn', turnId: 'next', state: 'completed', outcome: 'failure' }
          : { kind: 'turn', turnId: 'next', state: 'running' }
    },
    ...(newer === 'waiting'
      ? [
          {
            itemId: 'ask',
            revision: 1,
            sequence: 703,
            observedAt: n * 10 + 6,
            body: {
              kind: 'question',
              question: 'Choose layout',
              options: [],
              resolution: {
                state: 'pending',
                selectedOptionId: null,
                resolvedBy: null,
                resolvedAt: null
              }
            }
          } satisfies AgentJournalRenderItem
        ]
      : [])
  ]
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

it.each(['running', 'waiting', 'failed'] as const)(
  'reads a visible reply under a newer %s turn while leaving a sibling unread',
  (newer) => {
    const first = tree(1)[0]!
    const siblingPane = chatPaneKey('sibling')
    const sibling = {
      ...first,
      chatId: 'sibling',
      replyHistory: {
        paneKey: siblingPane,
        baseline: 0,
        turns: [{ id: 'sibling-reply', at: 14 }],
        sequence: 1
      }
    }
    const chats = [first, sibling]
    const { result } = renderHook(() => useBotReplyReceipts(bot, chats))
    expect(countBotReplies(bot.hostId, chats, result.current)).toBe(2)
    act(() => observe(1, newer))
    expect(unreadBotChat(first, result.current[botReplyReceiptKey(bot.hostId, paneKey)])).toBe(0)
    expect(countBotReplies(bot.hostId, chats, result.current)).toBe(1)
  }
)

it('retains the observed date until a legacy ended turn arrives', () => {
  const dated = { ...tree(1)[0]!, replyHistory: undefined, turnDone: { paneKey, at: 10 } }
  const first: BotChatTreeChat[] = [{ ...dated, turnDone: undefined }]
  const { result, rerender } = renderHook(
    ({ chats }) => countBotReplies(bot.hostId, chats, useBotReplyReceipts(bot, chats)),
    { initialProps: { chats: first } }
  )
  act(() => observe(1, 'running'))
  expect(result.current).toBe(1)
  rerender({ chats: [dated] })
  expect(result.current).toBe(0)
  rerender({ chats: [{ ...dated, turnDone: { paneKey, at: 20 } }] })
  expect(result.current).toBe(1)
  rerender({ chats: [{ ...dated, turnDone: { paneKey: chatPaneKey('successor'), at: 10 } }] })
  expect(result.current).toBe(1)
})

it('does not infer a current host position from a legacy date alone', () => {
  const newest = tree(1)[0]!
  expect(unreadBotChat(newest, { sequence: 0, at: 10000 })).toBe(1)
})

it('clears both projections from a host receipt without clearing a newer reply', () => {
  const { result, rerender } = mount(2)
  expect(result.current).toBe(2)
  const first = tree(2)[0]!
  const read = { ...first, replyHistory: { ...first.replyHistory!, seenThrough: 2 } }
  rerender({ chats: [read] })
  expect(unreadBotChat(read)).toBe(0)
  expect(result.current).toBe(0)
  const next = tree(3)[0]!
  rerender({ chats: [{ ...next, replyHistory: { ...next.replyHistory!, seenThrough: 2 } }] })
  expect(result.current).toBe(1)
})
it('adopts a receipt from another window through the storage event', () => {
  const { result } = mount(1)
  expect(result.current).toBe(1)
  const key = JSON.stringify(['bot-reply-reads', undefined, bot.hostId, bot.id])
  const newValue = JSON.stringify({
    [botReplyReceiptKey(bot.hostId, paneKey)]: { sequence: 1, at: 10 }
  })
  act(() => {
    localStorage.setItem(key, newValue)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }))
  })
  expect(result.current).toBe(0)
})

it('clears a running chat and its bot rollup when opened from Activity Inbox', () => {
  const chat = { ...tree(1)[0]!, live: 'replying' as const }
  const worktree = makeWorktree('bot-home', 'test', 'bot-home')
  const entry: ActivityInboxEntry = {
    kind: 'agent',
    key: 'running',
    at: 10,
    ask: false,
    read: false,
    bot,
    thread: {
      paneKey,
      paneTitle: chat.title,
      worktree,
      repo: null,
      tab: makeTerminalTab('tab', worktree.id, chat.title),
      agentType: 'codex',
      currentAgentState: 'working',
      currentAgentEntry: null,
      responsePreview: 'Earlier answer',
      latestTimestamp: 10,
      latestEvent: null,
      events: [],
      unread: true
    }
  }
  const stop = registerAgentSubjectReadCapture(paneKey, () => ({
    sessionId,
    target: { kind: 'local' },
    observedCursor: { epoch: 'epoch', sequence: 15 },
    observedTurnId: 'reply-1',
    observedTurnAt: 10,
    observationKey: 'reply-1'
  }))
  const threadActions = createActivityThreadActions({
    acknowledgeAgents: useAppStore.getState().acknowledgeAgents,
    unacknowledgeAgents: useAppStore.getState().unacknowledgeAgents,
    getMarkAllReadThreads: () => [entry.thread]
  })
  try {
    const { result } = renderHook(() => ({
      receipts: useBotReplyReceipts(bot, [chat]),
      inbox: useActivityInboxActions({
        entries: [entry],
        shownEntries: [entry],
        unreadItemRows: [],
        itemsByBot: new Map(),
        threadActions,
        selection: createActivityInboxSelection(),
        keepListed: () => {},
        openedKey: null,
        setOpened: () => {},
        setPopoverItem: () => {}
      })
    }))
    expect(countBotReplies(bot.hostId, [chat], result.current.receipts)).toBe(1)
    act(() => result.current.inbox.openEntry(entry))
    expect(
      unreadBotChat(chat, result.current.receipts[botReplyReceiptKey(bot.hostId, paneKey)])
    ).toBe(0)
    expect(countBotReplies(bot.hostId, [chat], result.current.receipts)).toBe(0)
  } finally {
    stop()
  }
})

it('clears the quiet dot when the chat’s newest reply was one nobody asked for', () => {
  const chat = tree(1)[0]!
  const quiet = {
    ...chat,
    replyHistory: { ...chat.replyHistory!, quiet: [{ id: 'reply-2', at: 20 }] }
  }
  const { result } = renderHook(() => useBotReplyReceipts(bot, [quiet]))
  const mark = () => {
    const read = result.current[botReplyReceiptKey(bot.hostId, paneKey)]
    return { count: unreadBotChat(quiet, read), dot: hasQuietBotActivity(quiet, read) }
  }
  expect(mark()).toEqual({ count: 1, dot: true })
  act(() => observe(2))
  expect(mark()).toEqual({ count: 0, dot: false })
})

// #384: the newest reply's turn answered, then a wakeup after a reply boundary ended on the marker.
function quietTailRead() {
  const observedCursor = { epoch: 'epoch', sequence: 900 }
  const observation = structuredAttentionReadObservation({
    ...EMPTY_STRUCTURED_AGENT_SESSION,
    cursor: observedCursor,
    items: replyTurnRows([
      { id: 'reply-1', rows: [say('Earlier answer.')] },
      {
        id: 'reply-2',
        rows: [think, tool, say('Synthetic answer.'), boundary, tool, say('\n\nNO_REPLY')]
      }
    ])
  })
  return { sessionId, target: { kind: 'local' as const }, observedCursor, ...observation }
}

it('clears a reply a quiet wakeup trails in its turn when the chat is viewed', () => {
  const { result } = mount(2)
  expect(result.current).toBe(2)
  act(() =>
    emitAgentSubjectReads([paneKey], [{ subjectKey: paneKey, structured: quietTailRead() }])
  )
  expect(result.current).toBe(0)
})

it('clears that reply on an explicit Mark Read while the chat is open', () => {
  const { result } = mount(2)
  // What the open chat's attention bridge captures: its transcript is newer than the lit edge.
  const stop = registerAgentSubjectReadCapture(paneKey, quietTailRead)
  try {
    expect(result.current).toBe(2)
    act(() => useAppStore.getState().acknowledgeAgents([paneKey], undefined, 'explicit'))
    expect(result.current).toBe(0)
  } finally {
    stop()
  }
})
