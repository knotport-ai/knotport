import { expect, it } from 'vitest'
import type { BotChatTreeChat } from './bot-chat-tree'
import { buildBotSidebarTree } from './bot-sidebar-tree'
import {
  botSidebarChatFoldTimes,
  splitOlderBotSidebarChats,
  type BotChatPositions
} from './bot-sidebar-older-chats'

function chat(chatId: string, other: Partial<BotChatTreeChat> = {}): BotChatTreeChat {
  return {
    chatId,
    title: chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: 1,
    tab: false,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...other
  }
}
const quiet = (n: number) =>
  Array.from({ length: n }, (_, i) => chat(`q${i}`, { lastActiveAt: i + 1 }))
const home = chat('home', { origin: 'home' })
const waiting = chat('waiting', {
  tasks: [
    {
      uid: 'wait',
      title: 'Review',
      number: 1,
      state: { kind: 'waiting', on: null },
      workerKeys: []
    }
  ]
})
function split(chats: BotChatTreeChat[], positions?: BotChatPositions, expanded = false) {
  const pins = ['live-pin']
  const views = buildBotSidebarTree({
    chats,
    workspaces: [],
    workspaceChats: {},
    foldOf: () => undefined,
    stepsOf: () => 0,
    activeLineId: null,
    pinnedChatIds: pins
  }).chats
  const times = botSidebarChatFoldTimes(
    views.map((v) => v.chat),
    {
      focusedAt: new Map(),
      heldSessionIds: new Set(['selected', ...pins]),
      heldLineIds: new Set(),
      readChats: chats,
      workspaces: [],
      workspaceChats: {},
      childrenOf: () => [],
      identityOf: (line: { id: string }) => line.id
    }
  )
  const result = splitOlderBotSidebarChats(
    views,
    times,
    30 * 86400000,
    null,
    new Set(pins),
    positions,
    expanded
  )
  return {
    recent: result.recent.map((v) => v.chat.chatId),
    older: result.older.map((v) => v.chat.chatId)
  }
}

it.each([
  [0, 0],
  [1, 0],
  [18, 0],
  [20, 0],
  [21, 0],
  [22, 2],
  [27, 7],
  [1000, 980]
])('pages %i quiet chats independently of elapsed time', (n, excess) => {
  const result = split([home, ...quiet(n), waiting])
  const ordered = quiet(n)
    .toReversed()
    .map((c) => c.chatId)
  expect(result.recent).toEqual(['home', 'waiting', ...ordered.slice(0, n - excess)])
  expect(result.older).toEqual(ordered.slice(n - excess))
})
it('retains priority rows, aliases, and distinct open roots while counting exactly four earlier chats', () => {
  const q = quiet(24)
  const selected = chat('root', { liveSessionId: 'selected' })
  expect(split([home, ...q, waiting, selected, ...q])).toEqual({
    recent: [
      'home',
      'waiting',
      'root',
      ...q
        .slice(4)
        .toReversed()
        .map((c) => c.chatId)
    ],
    older: ['q3', 'q2', 'q1', 'q0']
  })
  const result = split([
    home,
    ...q,
    chat('unread', { unread: true }),
    chat('running', { runningTotal: 1 }),
    chat('reply', { live: 'replying' }),
    chat('ask', { live: 'needs-you' }),
    chat('live-pin'),
    chat('pinned', { liveSessionId: 'live-pin' }),
    chat('ended', { closed: true }),
    chat('former', { formerHomeAt: 1 }),
    chat('run', { origin: 'automation' }),
    chat('thread', { origin: 'slack' }),
    chat('bot-group-member-room')
  ])
  expect(result.recent.slice(0, 6)).toEqual(['home', 'pinned', 'unread', 'running', 'reply', 'ask'])
  expect(result.recent).toHaveLength(26)
  expect(result.older).toEqual(['q3', 'q2', 'q1', 'q0'])
})
it('keeps a just-read row and a selected earlier row in place until the pointer leaves', () => {
  const q = quiet(24)
  const before = split([home, ...q, chat('read', { unread: true })])
  const next = [
    home,
    ...q.map((c) => (c.chatId === 'q0' ? { ...c, liveSessionId: 'selected' } : c)),
    chat('read')
  ]
  expect(split(next, before, true)).toEqual(before)
  const after = split(next)
  expect(after.recent[1]).toBe('q0')
  expect(after.older).toContain('read')
  expect(split(next.slice(0, -1), before, true).recent).not.toContain('read')
})
