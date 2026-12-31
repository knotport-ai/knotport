// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { makeTab } from '@/store/terminals/testing/terminal-tab.test-fixture'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { botChatFoldKey, type BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import { BotSidebarChats } from './BotSidebarChats'
import { chat, worker } from './bot-sidebar-entry-fixture'
import type { BotChatTree } from './use-bot-chat-tree'

const BOT = makeTestBot()

const workspace = (name: string): Worktree =>
  makeWorktree({
    id: `repo-1::/${name}`,
    repoId: 'repo-1',
    path: `/work/${name}`,
    displayName: name
  })

function renderHome(
  workers: BotChatTreeWorker[],
  workspaces: Worktree[],
  extra: {
    without?: string[]
    unread?: number
    children?: Map<string, Worktree[]>
    finished?: BotChatTreeWorker[]
    steps?: number
  } = {}
) {
  const tree: BotChatTree = {
    chats: [
      chat(
        'home',
        'Home Chat',
        'home',
        { running: workers, finished: extra.finished ?? [] },
        { tab: true, finishedTotal: (extra.finished?.length ?? 0) + (extra.unread ?? 0) }
      )
    ],
    workspaceChats: Object.fromEntries(workspaces.map(({ id }) => [id, 'home'])),
    workspacesWithoutWorkers: extra.without ?? [],
    groups: [],
    loadMore: () => {},
    state: 'ready',
    refreshFailed: false,
    landed: true,
    changeUnread: false,
    retry: () => {}
  }
  return render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <BotSidebarChats
          bot={BOT}
          tree={tree}
          workspaces={workspaces}
          allWorkspaces={workspaces}
          lineageChildrenByParentIdentity={extra.children ?? new Map()}
          activeLine={undefined}
          steps={{ home: extra.steps ?? 0 }}
          onStep={() => {}}
          showOlder={false}
          onToggleOlder={() => {}}
          onOpen={() => {}}
        />
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
}

const NOW = 1_700_000_000_000
const LEAF = '11111111-1111-4111-8111-111111111111'

/** One local terminal in the workspace, with this title. */
function openTerminal(at: Worktree, title: string) {
  const tab = makeTab({ id: 'tab', worktreeId: at.id, ptyId: 'pty', title })
  useAppStore.setState({
    tabsByWorktree: { [at.id]: [tab] },
    ptyIdsByTabId: { tab: ['pty'] },
    terminalLayoutsByTabId: {
      tab: {
        root: { type: 'leaf', leafId: LEAF },
        activeLeafId: LEAF,
        expandedLeafId: null,
        ptyIdsByLeafId: { [LEAF]: 'pty' }
      }
    }
  })
}

function reportAgent(at: Worktree, state: AgentStatusEntry['state']) {
  openTerminal(at, 'zsh')
  const paneKey = `tab:${LEAF}`
  const entry: AgentStatusEntry = {
    paneKey,
    worktreeId: at.id,
    agentType: 'claude',
    state,
    prompt: 'Read the logs',
    updatedAt: NOW,
    stateStartedAt: NOW,
    stateHistory: []
  }
  useAppStore.setState({ agentStatusByPaneKey: acceptedAgentStatuses([[paneKey, entry]]) })
}

beforeEach(() => {
  vi.setSystemTime(NOW)
  useAppStore.setState({ botChatFolds: { [botChatFoldKey(BOT.hostId, BOT.id, 'home')]: 'open' } })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('lists no workspace that no worker ran in, but one whose worker is past the page', () => {
  const [used, past, empty] = [workspace('used'), workspace('past'), workspace('empty')]
  renderHome([worker('used', 'running')], [used!, past!, empty!], {
    without: [empty!.id],
    unread: 1
  })
  expect(screen.getByText('used')).toBeTruthy()
  expect(screen.getByText('past')).toBeTruthy()
  expect(screen.queryByText('empty')).toBeNull()
})

it('shows a worker in a nested workspace once', () => {
  const [parent, child] = [workspace('parent'), workspace('child')]
  renderHome([worker('parent', 'running'), worker('child', 'running')], [parent!, child!], {
    children: new Map([[getWorktreeHostIdentity(parent!), [child!]]])
  })
  expect(screen.getAllByText('parent')).toHaveLength(1)
  expect(screen.getAllByText('child')).toHaveLength(1)
})

it('draws nested workspaces by their own workers: unused ones left out, those below moved up', () => {
  const [parent, unused, below] = ['parent', 'unused', 'below'].map(workspace)
  const [empty, moved] = ['empty', 'moved'].map(workspace)
  const { container } = renderHome(
    ['parent', 'below', 'moved'].map((name) => worker(name, 'running')),
    [parent!, empty!],
    {
      without: [empty!.id],
      children: new Map([
        [getWorktreeHostIdentity(parent!), [unused!]],
        [getWorktreeHostIdentity(unused!), [below!]],
        [getWorktreeHostIdentity(empty!), [moved!]]
      ])
    }
  )
  const lines = [...container.querySelectorAll('[data-bot-sidebar-line]')]
  expect(lines.map((line) => line.getAttribute('data-bot-sidebar-line')).sort()).toEqual(
    [parent!, below!, moved!].map(getWorktreeHostIdentity).sort()
  )
  expect(container.querySelectorAll('[data-bot-sidebar-worker]')).toHaveLength(0)
})

it('keeps a nested workspace while an agent works in it without a Dispatch', () => {
  const [parent, helper] = [workspace('parent'), workspace('helper')]
  const children = new Map([[getWorktreeHostIdentity(parent!), [helper!]]])
  const lists = () => {
    renderHome([worker('parent', 'running')], [parent!], { children })
    const listed = screen.queryAllByText('helper').length
    cleanup()
    return listed
  }
  reportAgent(helper!, 'waiting')
  expect(lists()).toBe(1)
  reportAgent(helper!, 'done')
  expect(lists()).toBe(0)
})

it("counts a terminal's animated title in a nested workspace only when it names an agent", () => {
  const [parent, helper] = [workspace('parent'), workspace('helper')]
  const lists = (title: string) => {
    openTerminal(helper!, title)
    renderHome([worker('parent', 'running')], [parent!], {
      children: new Map([[getWorktreeHostIdentity(parent!), [helper!]]])
    })
    const listed = screen.queryAllByText('helper').length
    cleanup()
    return listed
  }
  expect(lists('\u25d0 building')).toBe(0)
  expect(lists('\u280b Codex')).toBe(1)
})

it("does not list an empty nested workspace for an agent in another host's copy", () => {
  const parent = workspace('parent')
  const here: Worktree = { ...workspace('helper'), hostId: 'local', displayName: 'here' }
  const there: Worktree = { ...here, hostId: 'runtime:lab', displayName: 'there' }
  useAppStore.setState({ worktreesByRepo: { 'repo-1': [parent, here, there] } })
  reportAgent(here, 'working')
  renderHome([worker('parent', 'running')], [parent], {
    children: new Map([[getWorktreeHostIdentity(parent), [here, there]]])
  })
  expect(screen.getAllByText('here')).toHaveLength(1)
  expect(screen.queryByText('there')).toBeNull()
})

it('calls a worker with no readable task a worker', () => {
  const unreadable = { ...worker('', 'unreachable'), key: 'unreadable', worktreeId: undefined }
  const { container } = renderHome([unreadable], [])
  const row = container.querySelector('[data-bot-sidebar-worker="unreadable"]')!
  expect(row.textContent).toBe('Worker')
  expect(row.getAttribute('aria-label')).toBe('Worker')
})

it("lists each host's copy of a workspace by its own worker, an earlier page's copy too", () => {
  const here: Worktree = { ...workspace('twin'), hostId: 'local', displayName: 'here' }
  const there: Worktree = { ...here, hostId: 'runtime:lab', displayName: 'there' }
  const [a, b] = [workspace('a'), workspace('b')]
  const remote: BotChatTreeWorker = {
    ...worker('twin', 'running'),
    key: 'remote',
    hostId: 'runtime:lab',
    host: 'remote'
  }
  renderHome([remote], [here, there])
  expect(screen.queryByText('here')).toBeNull()
  expect(screen.getAllByText('there')).toHaveLength(1)
  cleanup()
  const own: BotChatTreeWorker = { ...worker('twin', 'done'), host: 'local' }
  renderHome([], [here, a!, b!, there], {
    finished: [own, worker('a', 'done'), worker('b', 'done'), { ...remote, state: 'done' }],
    steps: 1
  })
  expect(screen.getAllByText('here')).toHaveLength(1)
  expect(screen.getAllByText('there')).toHaveLength(1)
})
