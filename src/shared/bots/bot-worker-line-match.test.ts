import { describe, expect, it } from 'vitest'
import type { ExecutionHostId } from '../execution-host/execution-host'
import type { BotChatTreeChat, BotChatTreeWorker } from './bot-chat-tree'
import { buildBotSidebarTree } from './bot-sidebar-tree'
import { botWorkerMayRunOn } from './bot-worker-line-match'

type Line = { id: string; hostId?: ExecutionHostId }
const LAB = 'runtime:lab'
const identity = ({ id, hostId }: Line) => `${hostId ?? ''}|${id}`

const worker = (key: string, fields: Partial<BotChatTreeWorker> = {}): BotChatTreeWorker => ({
  key,
  title: key,
  state: 'running',
  startedAt: 1,
  worktreeId: 'twin',
  ...fields
})

const chat = (
  chatId: string,
  running: BotChatTreeWorker[],
  fields: Partial<BotChatTreeChat> = {}
): BotChatTreeChat => ({
  chatId,
  title: chatId,
  origin: chatId === 'home' ? 'home' : 'side',
  live: 'idle',
  lastActiveAt: 1,
  unread: false,
  closed: false,
  tab: true,
  running,
  runningTotal: running.length,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0,
  ...fields
})

/** Each chat's lines, as `identity=lead worker`, then its workers with a row of their own. */
function drawn(
  chats: BotChatTreeChat[],
  lines: Line[],
  extra: {
    places?: Record<string, string>
    nested?: Record<string, Line[]>
    open?: string
    bot?: ExecutionHostId
  } = {}
) {
  const view = buildBotSidebarTree<Line>({
    chats,
    workspaces: lines,
    workspaceChats: extra.places ?? { twin: chats[0]!.chatId },
    workspacesWithoutWorkers: [],
    nesting: {
      childrenOf: (line) => extra.nested?.[identity(line)] ?? [],
      identityOf: identity,
      hosts: { bot: extra.bot ?? 'local', of: ({ hostId }) => hostId }
    },
    foldOf: () => 'open',
    stepsOf: () => 0,
    isOpenLine: (line) => identity(line) === extra.open
  })
  return {
    rows: Object.fromEntries(
      view.chats.map(({ chat: { chatId }, lines: roots, leads, titles, workers }) => [
        chatId,
        [
          ...roots.flatMap((root) =>
            view.linesOf(root).map((line) => {
              expect(titles.lines[identity(line)]?.own).toBe(leads[identity(line)]?.title)
              return `${identity(line)}=${leads[identity(line)]?.key}`
            })
          ),
          ...workers.map(({ key }) => `run:${key}`)
        ]
      ])
    ),
    live: [...view.liveRoots].map(identity),
    notes: Object.fromEntries(view.notes),
    stray: view.stray.map(identity)
  }
}

const here: Line = { id: 'twin', hostId: 'local' }
const there: Line = { id: 'twin', hostId: LAB }

describe('two workspaces with one id on two hosts', () => {
  it('leaves out the empty copy, on whichever host it is', () => {
    const remote = worker('remote', { hostId: LAB, host: 'remote', note: 'handed-over' })
    expect(drawn([chat('home', [remote])], [here, there])).toEqual({
      rows: { home: ['runtime:lab|twin=remote'] },
      live: ['runtime:lab|twin'],
      notes: { 'runtime:lab|twin': 'handed-over' },
      stray: []
    })
    expect(drawn([chat('home', [worker('own', { host: 'local' })])], [here, there]).rows).toEqual({
      home: ['local|twin=own']
    })
  })

  it('leaves out an empty nested copy, and one listed without its twin', () => {
    const remote = worker('remote', { hostId: LAB, host: 'remote' })
    const parent: Line = { id: 'parent', hostId: 'local' }
    const chats = [chat('home', [remote, worker('lead', { worktreeId: 'parent', host: 'local' })])]
    const places = { twin: 'home', parent: 'home' }
    expect(drawn(chats, [parent], { places, nested: { 'local|parent': [here] } }).rows).toEqual({
      home: ['local|parent=lead', 'run:remote']
    })
  })

  it("puts each copy under its own worker's chat", () => {
    const chats = [
      chat('home', [worker('own', { host: 'local' })]),
      chat('topic', [worker('remote', { hostId: LAB, host: 'remote', state: 'needs-you' })])
    ]
    expect(drawn(chats, [here, there], { places: { twin: 'topic' } }).rows).toEqual({
      home: ['local|twin=own'],
      topic: ['runtime:lab|twin=remote']
    })
  })

  it('takes the chat of the newest worker in that copy', () => {
    const chats = [
      chat('home', [worker('old', { host: 'local' })]),
      chat('topic', [worker('new', { host: 'local', startedAt: 5 })])
    ]
    expect(drawn(chats, [here, there]).rows).toEqual({
      home: ['run:old'],
      topic: ['local|twin=new']
    })
  })

  it('gives a worker its own row when either copy could be its', () => {
    const unknown = chat('home', [worker('unknown')])
    expect(drawn([unknown], [here, there])).toEqual({
      rows: { home: ['run:unknown'] },
      live: [],
      notes: {},
      stray: []
    })
    // The open copy still shows where you are.
    expect(drawn([unknown], [here, there], { open: 'local|twin' }).stray).toEqual(['local|twin'])
    // With one copy alone there is nothing to confuse it with.
    expect(drawn([unknown], [there]).rows).toEqual({ home: ['runtime:lab|twin=unknown'] })
  })

  it('keeps the open empty copy apart from the listed one', () => {
    const own = chat('home', [worker('own', { host: 'local' })])
    expect(drawn([own], [here, there], { open: 'runtime:lab|twin' })).toMatchObject({
      rows: { home: ['local|twin=own'] },
      stray: ['runtime:lab|twin']
    })
  })
})

it.each<
  [string, Partial<BotChatTreeWorker>, ExecutionHostId | undefined, ExecutionHostId, boolean]
>([
  ["the bot's computer", { host: 'local' }, 'local', 'local', true],
  ["the bot's computer over SSH", { host: 'local' }, 'ssh:box', 'local', true],
  ['another server', { host: 'local' }, LAB, 'local', false],
  ['the server it names', { hostId: LAB, host: 'remote' }, LAB, 'local', true],
  ['a server it does not name', { hostId: LAB }, 'runtime:other', 'local', false],
  ['the computer that sent it away', { host: 'remote' }, 'local', 'local', false],
  ["a server bot's own host", { host: 'local' }, LAB, LAB, true],
  ["this computer, for a server's bot", { host: 'local' }, 'local', LAB, false],
  [
    "a server bot's host, sent elsewhere",
    { hostId: 'runtime:its-own', host: 'remote' },
    LAB,
    LAB,
    false
  ],
  [
    "a server's pairing this computer names otherwise",
    { hostId: 'runtime:its-own' },
    'runtime:x',
    LAB,
    true
  ],
  ['any host when none is recorded', {}, LAB, 'local', true],
  ['a workspace with no known host', { host: 'local' }, undefined, 'local', true]
])('may place a worker on %s', (_, fields, hostId, botHostId, expected) => {
  expect(botWorkerMayRunOn(worker('w', fields), hostId, botHostId)).toBe(expected)
})
