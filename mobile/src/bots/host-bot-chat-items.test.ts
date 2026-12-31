import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  botChatFoldKey,
  type BotChatTreeChat,
  type BotChatTreeWorker
} from '../../../src/shared/bots/bot-chat-tree'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { WorkspaceListItem, Worktree } from '../worktree/workspace-list/workspace-list-types'
import { hostBotChatItems } from './host-bot-chat-items'
import type { HostBotWorkerBranch } from './host-bot-worker-lines'

function chat(chatId: string, tab: boolean, workers: string[]): BotChatTreeChat {
  return {
    chatId,
    title: chatId,
    origin: 'side',
    live: 'needs-you',
    lastActiveAt: 1,
    unread: false,
    closed: false,
    tab,
    running: workers.map((worktreeId) => ({
      key: worktreeId,
      title: worktreeId,
      state: 'running' as const,
      startedAt: 1,
      worktreeId
    })),
    runningTotal: workers.length,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
}

const item = (worktreeId: string, isActive = false): WorkspaceListItem => ({
  row: {
    worktreeId,
    isActive,
    path: worktreeId,
    repoId: 'repo',
    repo: 'repo',
    branch: worktreeId,
    displayName: worktreeId,
    liveTerminalCount: 0,
    hasAttachedPty: false,
    unread: false,
    isPinned: false,
    linkedPR: null
  },
  view: {}
})

const NOW = 1_700_000_000_000
beforeEach(() => {
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

const hostOf = (row: Worktree) => row.hostId ?? ('local' as const)

/** A workspace row with one agent in this state, or none, whatever its own status says. */
const withAgent = (id: string, state?: RuntimeWorktreeAgentRow['state']): WorkspaceListItem => {
  const { row, view } = item(id)
  const agent = {
    paneKey: `${id}:pane`,
    parentPaneKey: null,
    agentType: 'claude' as const,
    prompt: '',
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: NOW,
    updatedAt: NOW
  }
  return { row: { ...row, status: 'working', agents: state ? [{ ...agent, state }] : [] }, view }
}

function items(activeId: string | null, closedWithChild = false): string[] {
  const branches: HostBotWorkerBranch[] = ['theirs', 'mine'].map((id) => ({
    id,
    lines: [item(id, id === activeId)]
  }))
  if (closedWithChild) {
    const local = item('theirs')
    branches[0].lines = [
      { ...local, row: { ...local.row, hostId: 'local' } },
      item('child', activeId === 'child')
    ]
    branches.push({
      id: 'theirs',
      lines: [{ ...local, row: { ...local.row, hostId: 'runtime:remote' } }]
    })
  }
  const result = hostBotChatItems({
    tree: {
      chats: [
        chat('greeting', true, ['mine']),
        closedWithChild
          ? { ...chat('elsewhere', false, []), closed: true, live: 'idle' }
          : { ...chat('elsewhere', false, []), live: 'idle' }
      ],
      workspaceChats: { mine: 'greeting', theirs: 'elsewhere' }
    },
    branches,
    home: item('home'),
    hostOf,
    hostKey: 'host',
    botId: 'agent',
    folds: { [botChatFoldKey('host', 'agent', 'greeting')]: 'open' },
    steps: {},
    dimmed: false
  })
  return (result ?? []).map((entry) => entry.view.botChat?.chat.chatId ?? entry.row.worktreeId)
}

describe('hostBotChatItems', () => {
  it('keeps quiet desktop side chats out of the mobile activity list', () => {
    const quiet = Array.from({ length: 27 }, (_, i) => ({
      ...chat(`quiet-${i}`, false, []),
      live: 'idle' as const
    }))
    const visible = hostBotChatItems({
      tree: { chats: [...quiet, chat('waiting', false, [])], workspaceChats: {} },
      branches: [],
      home: item('home'),
      hostOf,
      hostKey: 'host',
      botId: 'agent',
      folds: {},
      steps: {},
      dimmed: false
    })
    expect(visible?.map((row) => row.view.botChat?.chat.chatId)).toEqual(['waiting'])
  })

  it('leaves out the workspace of a chat it does not list', () => {
    expect(items(null)).toEqual(['greeting', 'mine'])
  })

  it('still shows the open workspace when no listed chat has it', () => {
    expect(items('theirs')).toEqual(['greeting', 'mine', 'theirs'])
  })

  it('keeps only the open workspace, not its branch, once their chat closes', () => {
    expect(items('child', true)).toEqual(['greeting', 'mine', 'child'])
    expect(items('mine', true)).toEqual(['greeting', 'mine'])
  })

  it('lists only workers under Home Chat, named by the item they are on', () => {
    const run = { key: 'headless', title: 'Read logs', state: 'running' as const, startedAt: 1 }
    const home: BotChatTreeChat = {
      ...chat('home-chat', true, ['repo-worker']),
      origin: 'home',
      live: 'replying',
      tasks: [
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
          workerKeys: ['headless']
        },
        {
          uid: 'copy',
          number: 14,
          title: 'Approve the copy',
          state: { kind: 'needs-you', questions: 1 },
          workerKeys: []
        }
      ]
    }
    const list = (read: BotChatTreeChat, branches: HostBotWorkerBranch[]) =>
      hostBotChatItems({
        tree: { chats: [read], workspaceChats: { 'repo-worker': 'home-chat' } },
        branches,
        home: item('home'),
        hostOf,
        hostKey: 'host',
        botId: 'agent',
        folds: { [botChatFoldKey('host', 'agent', 'home-chat')]: 'open' },
        steps: {},
        dimmed: false
      })!.map(({ view }) => view)
    const branches = [{ id: 'repo-worker', lines: [item('repo-worker')] }]
    const both = { ...home, running: [...home.running, run], runningTotal: 2 }

    const [row, line, worker, ...rest] = list(both, branches)
    expect(row!.botChat?.chat.chatId).toBe('home-chat')
    expect(line!.botChatLine?.title?.item).toEqual({ number: 12, title: 'Fix the CSV import' })
    expect(worker!.botChatWorker).toMatchObject({
      worker: run,
      title: { own: 'Read logs', item: { number: 13, title: 'Read the crash logs' } }
    })
    expect(rest).toEqual([])
    // A worker with no workspace is enough to list Home Chat; items alone are not.
    expect(list({ ...both, running: [run] }, [])).toHaveLength(2)
    expect(list({ ...home, running: [], runningTotal: 0 }, [])).toEqual([])
  })

  const listOpen = (
    chats: BotChatTreeChat[],
    branches: HostBotWorkerBranch[],
    workspaceChats: Record<string, string>,
    workspacesWithoutWorkers: string[] = [],
    withDepth = false
  ) =>
    hostBotChatItems({
      tree: { chats, workspaceChats, workspacesWithoutWorkers },
      branches,
      home: item('home'),
      hostOf,
      hostKey: 'host',
      botId: 'agent',
      folds: Object.fromEntries(
        chats.map(({ chatId }) => [botChatFoldKey('host', 'agent', chatId), 'open' as const])
      ),
      steps: {},
      dimmed: false
    })!.map(
      ({ view, row }) =>
        view.botChat?.chat.chatId ??
        (view.botChatWorker
          ? `run:${view.botChatWorker.worker.key}`
          : [...(withDepth ? [view.botChatLine?.depth] : []), row.worktreeId].join(' '))
    )

  it.each([
    ['with no workspace', {}],
    ['in a checkout the phone does not list', { worktreeId: 'main-checkout' }]
  ])('keeps a quiet side chat whose worker runs %s', (_, place) => {
    const run = { key: 'run', title: 'Read logs', state: 'running' as const, startedAt: 1 }
    const quiet = { ...chat('quiet', false, []), live: 'idle' as const }
    const side = { ...quiet, running: [{ ...run, ...place }], runningTotal: 1 }
    expect(listOpen([side], [], {})).toEqual(['quiet', 'run:run'])
    // Once it ends the chat is quiet again.
    const ended = { ...run, ...place, state: 'done' as const }
    expect(listOpen([{ ...quiet, finished: [ended], finishedTotal: 1 }], [], {})).toEqual([])
  })

  it('draws the worker of a nested workspace once, on the line its branch already has', () => {
    const branch = { id: 'parent', lines: [item('parent'), item('child')] }
    const list = listOpen([chat('greeting', true, ['parent', 'child', 'elsewhere'])], [branch], {
      parent: 'greeting',
      child: 'greeting'
    })
    expect(list).toEqual(['greeting', 'parent', 'child', 'run:elsewhere'])
  })

  it('lists nested workspaces by their own workers and chats, those under an unused one moved up', () => {
    const branches: HostBotWorkerBranch[] = [
      {
        id: 'parent',
        lines: ['parent', 'other', 'unused', 'below', 'other-below'].map((id) => item(id)),
        parents: [0, 0, 0, 2, 1]
      },
      { id: 'empty', lines: ['empty', 'moved'].map((id) => item(id)), parents: [0, 0] }
    ]
    const chats = [
      chat('greeting', true, ['parent', 'below', 'moved']),
      chat('topic', true, ['other', 'other-below'])
    ]
    const places = {
      parent: 'greeting',
      below: 'greeting',
      moved: 'greeting',
      other: 'topic',
      'other-below': 'topic'
    }
    expect(listOpen(chats, branches, places, [], true)).toEqual([
      'greeting',
      '1 parent',
      '2 below',
      '1 moved',
      'topic',
      '1 other',
      '2 other-below'
    ])
  })

  it('keeps a nested workspace whose agent works without a Dispatch', () => {
    const list = (state?: RuntimeWorktreeAgentRow['state']) =>
      listOpen(
        [chat('greeting', true, ['parent'])],
        [{ id: 'parent', lines: [item('parent'), withAgent('helper', state)] }],
        { parent: 'greeting' }
      )
    expect(list('working')).toEqual(['greeting', 'parent', 'helper'])
    expect(list('waiting')).toEqual(['greeting', 'parent', 'helper'])
    expect(list('done')).toEqual(['greeting', 'parent'])
    // An ordinary terminal's spinning title makes the workspace read as working, with no agent there.
    expect(list()).toEqual(['greeting', 'parent'])
  })

  it.each([false, true])(
    'keeps a read, idle side chat whose nested agent waits for approval (tab: %s)',
    (tab) => {
      const ended = { key: 'ended', title: 'Read logs', state: 'done' as const, startedAt: 1 }
      const quiet = {
        ...chat('quiet', tab, []),
        live: 'idle' as const,
        finished: [{ ...ended, worktreeId: 'parent' }],
        finishedTotal: 1
      }
      const list = (state?: RuntimeWorktreeAgentRow['state']) =>
        listOpen([quiet], [{ id: 'parent', lines: [item('parent'), withAgent('helper', state)] }], {
          parent: 'quiet'
        })
      expect(list('waiting')).toEqual(['quiet', 'parent', 'helper'])
      expect(list('done')).toEqual([])
      expect(list()).toEqual([])
    }
  )

  it('counts a nested agent waiting for approval though its workspace had a worker of its own', () => {
    const ended = (worktreeId: string) => ({
      key: worktreeId,
      title: 'Read logs',
      state: 'done' as const,
      startedAt: 1,
      worktreeId
    })
    const quiet = {
      ...chat('quiet', false, []),
      live: 'idle' as const,
      finished: [ended('parent'), ended('child')],
      finishedTotal: 2
    }
    const home = { ...chat('home-chat', true, []), origin: 'home' as const, live: 'idle' as const }
    const list = (side: BotChatTreeChat, state?: RuntimeWorktreeAgentRow['state']) =>
      listOpen(
        [home, side],
        [{ id: 'parent', lines: [item('parent'), withAgent('child', state)] }],
        { parent: 'quiet', child: 'quiet' }
      )
    expect(list(quiet, 'waiting')).toEqual(['quiet', 'parent', 'child'])
    expect(list(quiet, 'done')).toEqual([])
    // Its chat closed, the agent lists with Home, and its ended parent stays out.
    expect(list({ ...quiet, closed: true }, 'waiting')).toEqual(['home-chat', 'child'])
    expect(list({ ...quiet, closed: true }, 'done')).toEqual([])
  })

  it("opens each host's copy of a workspace at its own worker, and lists no empty one", () => {
    const run = (key: string, fields: Partial<BotChatTreeWorker>) => ({
      key,
      title: key,
      state: 'running' as const,
      startedAt: 1,
      worktreeId: 'twin',
      ...fields
    })
    const copy = (hostId: 'local' | 'runtime:lab') => {
      const { row, view } = item('twin')
      return { id: 'twin', lines: [{ row: { ...row, hostId }, view }] }
    }
    const list = (running: BotChatTreeWorker[]) =>
      hostBotChatItems({
        tree: {
          chats: [{ ...chat('greeting', true, []), running, runningTotal: running.length }],
          workspaceChats: { twin: 'greeting' },
          workspacesWithoutWorkers: []
        },
        branches: [copy('local'), copy('runtime:lab')],
        home: item('home'),
        hostOf,
        hostKey: 'host',
        botId: 'agent',
        folds: { [botChatFoldKey('host', 'agent', 'greeting')]: 'open' },
        steps: {},
        dimmed: false
      })!
        .slice(1)
        .map(({ row, view }) =>
          view.botChatWorker
            ? `run:${view.botChatWorker.worker.key}`
            : `${row.hostId}=${view.botChatLine?.opens?.worker.key}`
        )
    const remote = run('remote', { hostId: 'runtime:lab', host: 'remote' })
    expect(list([run('own', { host: 'local' }), remote])).toEqual([
      'local=own',
      'runtime:lab=remote'
    ])
    expect(list([remote])).toEqual(['runtime:lab=remote'])
    expect(list([run('unknown', {})])).toEqual(['run:unknown'])
  })

  it('lists no Home Chat for a workspace no worker ever ran in', () => {
    const home = { ...chat('home-chat', true, []), origin: 'home' as const, live: 'idle' as const }
    const branches = [{ id: 'moved-in', lines: [item('moved-in')] }]
    const places = { 'moved-in': 'home-chat' }
    expect(listOpen([home], branches, places, ['moved-in'])).toEqual([])
    // A finished run past the shown page still places its workspace.
    expect(listOpen([home], branches, places)).toEqual(['home-chat', 'moved-in'])
  })
})
