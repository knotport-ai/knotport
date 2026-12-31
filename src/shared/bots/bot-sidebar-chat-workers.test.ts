import { describe, expect, it } from 'vitest'
import type { BotChatTreeChat, BotChatTreeWorker } from './bot-chat-tree'
import type { ChatTask } from './bot-chat-tasks'
import { buildBotSidebarTree } from './bot-sidebar-tree'
import { botWorkerTitleText } from './bot-worker-title'

const FROM = { kind: 'bot', botId: 'reviewer', name: 'Reviewer' } as const

function chat(overrides: Partial<BotChatTreeChat> = {}): BotChatTreeChat {
  const running = overrides.running ?? []
  return {
    chatId: 'home',
    title: 'Home Chat',
    origin: 'home',
    live: 'replying',
    lastActiveAt: 1,
    unread: false,
    closed: false,
    tab: true,
    running,
    runningTotal: running.length,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

function worker(key: string, overrides: Partial<BotChatTreeWorker> = {}): BotChatTreeWorker {
  return { key, title: `Task of ${key}`, state: 'running', startedAt: 1, ...overrides }
}

const items: ChatTask[] = [
  {
    uid: 'ask',
    number: 7,
    title: 'Approve the copy',
    state: { kind: 'needs-you', questions: 1 },
    workerKeys: []
  },
  {
    uid: 'import',
    number: 12,
    title: 'Fix the CSV import',
    state: { kind: 'working', with: [] },
    workerKeys: ['repo-worker']
  },
  {
    uid: 'logs',
    number: 13,
    title: 'Read the crash logs',
    state: { kind: 'working', with: [] },
    workerKeys: ['folder-worker']
  }
]

function view(read: BotChatTreeChat, workspaces: { id: string }[] = [], open = true) {
  return buildBotSidebarTree({
    chats: [read],
    workspaces,
    workspaceChats: Object.fromEntries(workspaces.map((line) => [line.id, read.chatId])),
    foldOf: () => (open ? 'open' : 'folded'),
    stepsOf: () => 0,
    activeLineId: null
  }).chats[0]!
}

describe.each(['home', 'side'] as const)("a %s chat's children", (origin) => {
  it('are its workers alone, each named by the item it is on', () => {
    const read = chat({
      origin,
      tasks: items,
      requests: [{ messageId: 'm', from: FROM, purpose: 'handoff', subject: 'Check the title' }],
      activity: { kind: 'working', on: null, with: [] },
      running: [
        worker('repo-worker', { worktreeId: 'wt' }),
        worker('folder-worker'),
        worker('loose')
      ]
    })
    const { lines, workers, titles, foldable, ...rest } = view(read, [{ id: 'wt' }])
    expect(rest).not.toHaveProperty('tasks')
    expect(foldable).toBe(true)
    expect(lines.map((line) => botWorkerTitleText(titles.lines[line.id]!))).toEqual([
      '#12 Fix the CSV import'
    ])
    expect(workers.map((each) => botWorkerTitleText(titles.workers[each.key]!))).toEqual([
      '#13 Read the crash logs',
      'Task of loose'
    ])
  })

  it('are none while only items, requests or its own turn are open', () => {
    const read = chat({
      origin,
      tasks: items.map((item) => ({ ...item, workerKeys: [] })),
      requests: [{ messageId: 'm', from: FROM, purpose: 'handoff', subject: 'Check the title' }],
      activity: { kind: 'waiting-on-you', count: 1 }
    })
    expect(view(read)).toMatchObject({ foldable: false, open: false, lines: [], workers: [] })
  })

  it('are counted when folded, not its items', () => {
    const read = chat({ origin, tasks: items, running: [worker('folder-worker')] })
    expect(view(read, [], false).trailing).toEqual({
      kind: 'summary',
      counts: { waiting: 0, running: 1 }
    })
  })
})

it('keeps the negotiation line of a negotiation with no worker', () => {
  const read = chat({ origin: 'side', negotiation: { kind: 'person', name: 'Taylor' } })
  expect(view(read)).toMatchObject({ foldable: true, open: true, lines: [], workers: [] })
})

describe('a workspace under the bot', () => {
  const list = (
    read: BotChatTreeChat,
    ids: string[],
    extra: {
      workspacesWithoutWorkers?: string[]
      nested?: Record<string, string[]>
      active?: string
    } = {}
  ) =>
    buildBotSidebarTree({
      chats: [read],
      workspaces: ids.map((id) => ({ id })),
      workspaceChats: Object.fromEntries(ids.map((id) => [id, read.chatId])),
      workspacesWithoutWorkers: extra.workspacesWithoutWorkers,
      nesting: {
        childrenOf: ({ id }) => (extra.nested?.[id] ?? []).map((child) => ({ id: child })),
        identityOf: ({ id }) => id
      },
      foldOf: () => 'open',
      stepsOf: () => 0,
      activeLineId: extra.active ?? null
    })
  const done = (key: string, worktreeId?: string) =>
    worker(key, { state: 'done', ...(worktreeId ? { worktreeId } : {}) })

  it('is no row, and opens no chat, while no worker ever ran in it', () => {
    const empty = list(chat({ live: 'idle' }), ['empty'], { workspacesWithoutWorkers: ['empty'] })
    expect(empty.chats[0]).toMatchObject({ foldable: false, open: false, lines: [], paging: null })
    expect(empty.stray).toEqual([])
    // One open now still shows where you are, outside every chat.
    const open = list(chat({ live: 'idle' }), ['empty'], {
      workspacesWithoutWorkers: ['empty'],
      active: 'empty'
    })
    expect(open.chats[0]!.lines).toEqual([])
    expect(open.stray).toEqual([{ id: 'empty' }])
  })

  it('stays a row, and is paged, when its worker is past the finished workers read', () => {
    const read = chat({
      live: 'idle',
      finished: [done('a', 'a'), done('b', 'b')],
      finishedTotal: 5
    })
    const { chats } = list(read, ['a', 'b', 'c', 'd', 'e', 'empty'], {
      workspacesWithoutWorkers: ['empty']
    })
    expect(chats[0]!.lines.map((line) => line.id)).toEqual(['a', 'b'])
    expect(chats[0]!.paging).toEqual({ count: 3 })
  })

  it('from a host that names none counts only while its Home has workers not read', () => {
    const read = chat({ live: 'idle', finished: [done('a', 'a')], finishedTotal: 1 })
    expect(list(read, ['a', 'b']).chats[0]!.lines).toEqual([{ id: 'a' }])
    expect(list({ ...read, finishedTotal: 2 }, ['a', 'b']).chats[0]!.lines).toHaveLength(2)
  })

  it('keeps a row for each other worker live in it, on the same item or not', () => {
    const at = { worktreeId: 'wt' }
    const read = chat({
      tasks: [
        { ...items[1]!, workerKeys: ['lead', 'helper', 'earlier'] },
        { ...items[2]!, workerKeys: ['other-item'] }
      ],
      running: [
        worker('lead', { ...at, startedAt: 9 }),
        worker('helper', { ...at, state: 'needs-you' }),
        worker('loose', at)
      ],
      finished: [done('earlier', 'wt'), done('other-item', 'wt'), done('ended', 'wt')],
      finishedTotal: 3
    })
    const { lines, workers, titles, leads } = list(read, ['wt']).chats[0]!
    expect(leads.wt!.key).toBe('lead')
    expect(lines.map((line) => botWorkerTitleText(titles.lines[line.id]!))).toEqual([
      '#12 Task of lead · Fix the CSV import'
    ])
    // An ended run on the line's own item, or on none, is still that line's.
    expect(workers.map((each) => botWorkerTitleText(titles.workers[each.key]!))).toEqual([
      '#12 Task of helper · Fix the CSV import',
      'Task of loose',
      '#13 Read the crash logs'
    ])
  })

  it('is drawn once when another line nests it, which then counts as live with it', () => {
    const idle = ['a', 'b', 'c'].map((id) => done(id, id))
    const read = chat({
      running: [worker('nested', { worktreeId: 'child' })],
      finished: [...idle, done('root', 'root')],
      finishedTotal: 4
    })
    const { lines, workers } = list(read, ['a', 'b', 'c', 'root', 'child'], {
      nested: { root: ['child'] }
    }).chats[0]!
    expect(lines.map((line) => line.id)).toEqual(['root', 'a', 'b', 'c'])
    expect(workers).toEqual([])
  })

  it('tells two rows of one item apart when neither has a line', () => {
    const at = { worktreeId: 'main-checkout' }
    const read = chat({
      tasks: [{ ...items[1]!, workerKeys: ['one', 'two'] }],
      running: [worker('one', at), worker('two', at)]
    })
    const { workers, titles } = list(read, []).chats[0]!
    expect(workers.map((each) => botWorkerTitleText(titles.workers[each.key]!))).toEqual([
      '#12 Task of one · Fix the CSV import',
      '#12 Task of two · Fix the CSV import'
    ])
  })
})

describe('workspaces nested under others', () => {
  const side = { origin: 'side', live: 'idle' } as const
  const ran = (...ids: string[]) => ({
    finished: ids.map((id) => worker(id, { state: 'done', worktreeId: id })),
    finishedTotal: ids.length
  })
  /** `tree`: each workspace's children; `places`: the chat of each a worker ran in. */
  const drawn = (
    chats: BotChatTreeChat[],
    roots: string[],
    tree: Record<string, string[]>,
    places: Record<string, string>,
    now: { live?: string[]; open?: string; without?: string[] } = {}
  ) => {
    const view = buildBotSidebarTree({
      chats,
      workspaces: roots.map((id) => ({ id })),
      workspaceChats: places,
      workspacesWithoutWorkers: now.without ?? [],
      nesting: {
        childrenOf: ({ id }) => (tree[id] ?? []).map((child) => ({ id: child })),
        identityOf: ({ id }) => id,
        hasLiveAgent: ({ id }) => now.live?.includes(id) === true
      },
      foldOf: () => 'open',
      stepsOf: () => 0,
      isOpenLine: ({ id }) => id === now.open
    })
    const shape = ({ id }: { id: string }): string => {
      const below = view.childrenByIdentity.get(id) ?? []
      return below.length > 0 ? `${id}(${below.map(shape).join(' ')})` : id
    }
    return {
      ...Object.fromEntries(
        view.chats.map(({ chat: { chatId }, lines, workers }) => [
          chatId,
          [...lines.map(shape), ...workers.map((each) => `run:${each.key}`)]
        ])
      ),
      ...(view.stray.length > 0 ? { stray: view.stray.map(shape) } : {})
    }
  }

  it('leaves out a child no worker ran in, and keeps what is under it', () => {
    const read = chat(ran('parent', 'grandchild'))
    const places = { parent: 'home', grandchild: 'home' }
    expect(
      drawn([read], ['parent'], { parent: ['empty', 'unused'], empty: ['grandchild'] }, places)
    ).toEqual({ home: ['parent(grandchild)'] })
  })

  it('moves children up when no worker ran in their parent, past the finished page too', () => {
    const read = chat({ ...ran('b'), finishedTotal: 2 })
    expect(
      drawn(
        [read],
        ['empty'],
        { empty: ['b', 'c'], c: ['d'] },
        { empty: 'home', b: 'home', d: 'home' },
        {
          without: ['empty']
        }
      )
    ).toEqual({ home: ['b', 'd'] })
  })

  it("puts each under its own worker's chat, once", () => {
    const chats = [
      chat({ ...ran('parent', 'back') }),
      chat({ ...side, chatId: 'topic', ...ran('child', 'below') })
    ]
    const places = { parent: 'home', back: 'home', child: 'topic', below: 'topic' }
    const tree = { parent: ['child'], child: ['below', 'back'] }
    // A client can also list a nested one at the top.
    expect(drawn(chats, ['child', 'parent'], tree, places)).toEqual({
      home: ['parent(back)'],
      topic: ['child(below)']
    })
  })

  it('leaves out one whose chat is not listed', () => {
    const closed = chat({ ...side, chatId: 'old', closed: true, ...ran('child') })
    const read = chat(ran('parent'))
    const places = { parent: 'home', child: 'old' }
    expect(drawn([read, closed], ['parent'], { parent: ['child'] }, places)).toEqual({
      home: ['parent']
    })
  })

  it('keeps one with an agent at work though no Dispatch ran there', () => {
    const chats = [chat(ran('a', 'b', 'c')), chat({ ...side, chatId: 'topic', ...ran('parent') })]
    const places = { a: 'home', b: 'home', c: 'home', parent: 'topic' }
    const tree = { parent: ['helper'], empty: ['alone'] }
    const roots = ['a', 'b', 'c', 'parent', 'empty']
    expect(drawn(chats, roots, tree, places, { live: ['helper', 'alone'] })).toEqual({
      // Live, so it leads and is never paged away.
      home: ['alone', 'a', 'b', 'c'],
      topic: ['parent(helper)']
    })
    expect(drawn(chats, roots, tree, places)).toEqual({ home: ['a', 'b', 'c'], topic: ['parent'] })
  })

  it('counts an agent at work in a workspace whose own worker ended', () => {
    const topic = chat({ ...side, chatId: 'topic', ...ran('a', 'b', 'c', 'parent', 'child') })
    const places = Object.fromEntries(['a', 'b', 'c', 'parent', 'child'].map((id) => [id, 'topic']))
    const list = (read: BotChatTreeChat, live: string[]) =>
      drawn([chat(), read], ['a', 'b', 'c', 'parent'], { parent: ['child'] }, places, { live })
    // Live, so its branch leads instead of paging away.
    expect(list(topic, ['child'])).toEqual({ home: [], topic: ['parent(child)', 'a', 'b', 'c'] })
    expect(list(topic, [])).toEqual({ home: [], topic: ['a', 'b'] })
    // Its own chat gone, only the live one moves to Home.
    const closed = { ...topic, closed: true }
    expect(list(closed, ['child'])).toEqual({ home: ['child'] })
    expect(list(closed, ['parent'])).toEqual({ home: ['parent'] })
    expect(list(closed, [])).toEqual({ home: [] })
  })

  it('still shows the open one outside the chats when no worker ran in it', () => {
    const read = chat(ran('parent', 'below'))
    const tree = { parent: ['empty'], empty: ['below'] }
    const places = { parent: 'home', below: 'home' }
    expect(drawn([read], ['parent'], tree, places, { open: 'empty' })).toEqual({
      home: ['parent(below)'],
      stray: ['empty']
    })
    expect(drawn([read], ['parent'], tree, places, { open: 'below' })).toEqual({
      home: ['parent(below)']
    })
  })

  it('stops at a lineage loop', () => {
    const read = chat(ran('a', 'b'))
    const tree = { a: ['b'], b: ['a'] }
    expect(drawn([read], ['a', 'b'], tree, { a: 'home', b: 'home' })).toEqual({ home: ['a(b)'] })
  })
})

it('lists an agent at work under a chat that cannot list with Home', () => {
  const archived = chat({ origin: 'side', live: 'idle', chatId: 'old', archivedAt: 1 })
  const view = buildBotSidebarTree({
    chats: [chat({ live: 'idle' }), archived],
    workspaces: [{ id: 'parent' }],
    workspaceChats: { parent: 'old' },
    nesting: {
      childrenOf: ({ id }) => (id === 'parent' ? [{ id: 'helper' }] : []),
      identityOf: ({ id }) => id,
      hasLiveAgent: ({ id }) => id === 'helper'
    },
    foldOf: () => 'open',
    stepsOf: () => 0,
    activeLineId: null
  })
  expect(view.chats.map(({ chat: { chatId }, lines }) => [chatId, lines])).toEqual([
    ['home', [{ id: 'helper' }]]
  ])
})
