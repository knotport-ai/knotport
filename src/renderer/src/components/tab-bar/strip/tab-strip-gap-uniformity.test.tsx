// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { DndContext } from '@dnd-kit/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Bot } from '../../../../../shared/bot-types'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import TabBar from '../TabBar'
import { ChatTabStrip } from './ChatTabStrip'

const initial = useAppStore.getState()
const noop = (): void => {}

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: () => new Promise(() => {})
}))

const BOT_CHAT_SESSION_ID = 'chat-bot-home'

const SAMPLE_BOT: Bot = {
  id: 'bot-ask',
  name: 'Ask',
  hostId: 'local',
  folder: 'ask',
  folderWorkspaceId: 'fw-bot-ask',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: BOT_CHAT_SESSION_ID,
  createdAt: 1,
  updatedAt: 1
}

const BOT_WORKSPACE_ID = folderWorkspaceKey(SAMPLE_BOT.folderWorkspaceId)

type AgentSessionTab = Tab & { contentType: 'agent-session' }

function makeAgentSessionTab(
  overrides: Partial<AgentSessionTab> & Pick<AgentSessionTab, 'id' | 'entityId'>
): AgentSessionTab {
  return {
    worktreeId: BOT_WORKSPACE_ID,
    groupId: 'g-1',
    executionHostId: 'local',
    contentType: 'agent-session',
    label: 'Chat',
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1,
    agentSessionAgent: 'claude',
    ...overrides
  }
}

function renderTabBar(
  worktreeId: string,
  agentSessionTabs: AgentSessionTab[],
  activeTabId: string | null
) {
  return render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <DndContext>
          <TabBar
            tabs={[]}
            agentSessionTabs={agentSessionTabs}
            activeTabId={activeTabId}
            activeTabType="agent-session"
            worktreeId={worktreeId}
            groupId="g-1"
            groupActiveTabId={activeTabId}
            expandedPaneByTabId={{}}
            onActivate={noop}
            onActivateAgentSession={noop}
            onClose={noop}
            onCloseOthers={noop}
            onCloseToRight={noop}
            onCloseToLeft={noop}
            onNewTerminalTab={noop}
            onNewBrowserTab={noop}
            onNewFileTab={noop}
            onOpenFileTab={noop}
            onSetCustomTitle={noop}
            onSetTabColor={noop}
            onTogglePaneExpand={noop}
          />
        </DndContext>
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

beforeEach(() => {
  const pending = new Promise<never>(() => {})
  const namespace = (): Record<string, unknown> =>
    new Proxy(
      {},
      {
        get: (_t, key) =>
          typeof key === 'string' && /^on[A-Z]/.test(key) ? () => () => {} : () => pending
      }
    )
  vi.stubGlobal('api', new Proxy({}, { get: () => namespace() }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  )
  setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
})

afterEach(() => {
  cleanup()
  publishBots([])
  useAppStore.setState(initial, true)
  vi.unstubAllGlobals()
})

describe('Global uniform 2px tab strip gaps', () => {
  it('uses pl-tab-strip-gap pr-tab-strip-shoulder on tab-bar-surface when pinnedCount > 0 with extra tabs', () => {
    const botHomeTab = makeAgentSessionTab({ id: 'tab-home', entityId: BOT_CHAT_SESSION_ID })
    const sideTab = makeAgentSessionTab({ id: 'tab-side', entityId: 'chat-side', label: 'Topic' })
    const botWorktree = makeWorktree({
      id: BOT_WORKSPACE_ID,
      repoId: 'folder-repo',
      path: '/bots/ask',
      displayName: 'Ask'
    })
    publishBots([SAMPLE_BOT])
    useAppStore.setState({
      repos: [
        {
          id: 'folder-repo',
          path: '/bots/ask',
          displayName: 'Ask',
          badgeColor: '',
          addedAt: 1,
          kind: 'folder'
        }
      ],
      worktreesByRepo: { 'folder-repo': [botWorktree] },
      activeWorktreeId: botWorktree.id,
      activeGroupIdByWorktree: { [botWorktree.id]: 'g-1' },
      unifiedTabsByWorktree: { [botWorktree.id]: [botHomeTab, sideTab] }
    })

    const view = renderTabBar(botWorktree.id, [botHomeTab, sideTab], botHomeTab.id)
    const pinnedSlot = view.baseElement.querySelector<HTMLElement>('[data-pinned-home-slot]')!
    const scroller = view.baseElement.querySelector<HTMLElement>('[data-tab-strip-scroller]')!
    const addButton = view.baseElement.querySelector<HTMLElement>(
      '[data-contextual-tour-target="tab-create-menu"]'
    )!

    expect(pinnedSlot).not.toBeNull()
    expect(pinnedSlot.classList.contains('pl-tab-strip-inset')).toBe(true)

    expect(scroller.hasAttribute('data-pinned-home-adjacent')).toBe(true)
    expect(scroller.classList.contains('gap-tab-strip-gap')).toBe(true)
    expect(scroller.classList.contains('pl-tab-strip-gap')).toBe(true)
    expect(scroller.classList.contains('pr-tab-strip-shoulder')).toBe(true)
    expect(scroller.classList.contains('px-tab-strip-inset')).toBe(false)
    expect(scroller.classList.contains('pl-tab-strip-inset')).toBe(false)

    expect(addButton.classList.contains('ml-tab-strip-inset')).toBe(false)
    expect(addButton.classList.contains('ml-0.5')).toBe(false)
  })

  it('uses ml-tab-strip-gap on the + button when only a pinned Home tab is open', () => {
    const botHomeTab = makeAgentSessionTab({ id: 'tab-home', entityId: BOT_CHAT_SESSION_ID })
    const botWorktree = makeWorktree({
      id: BOT_WORKSPACE_ID,
      repoId: 'folder-repo',
      path: '/bots/ask',
      displayName: 'Ask'
    })
    publishBots([SAMPLE_BOT])
    useAppStore.setState({
      repos: [
        {
          id: 'folder-repo',
          path: '/bots/ask',
          displayName: 'Ask',
          badgeColor: '',
          addedAt: 1,
          kind: 'folder'
        }
      ],
      worktreesByRepo: { 'folder-repo': [botWorktree] },
      activeWorktreeId: botWorktree.id,
      activeGroupIdByWorktree: { [botWorktree.id]: 'g-1' },
      unifiedTabsByWorktree: { [botWorktree.id]: [botHomeTab] }
    })

    const view = renderTabBar(botWorktree.id, [botHomeTab], botHomeTab.id)
    const addButton = view.baseElement.querySelector<HTMLElement>(
      '[data-contextual-tour-target="tab-create-menu"]'
    )!

    expect(addButton.classList.contains('ml-tab-strip-gap')).toBe(true)
    expect(addButton.classList.contains('ml-tab-strip-inset')).toBe(false)
  })

  it('uses pl-tab-strip-inset pr-tab-strip-shoulder on tab-bar-surface when pinnedCount === 0', () => {
    const checkout = makeWorktree({
      id: 'repo-1::/src/repo',
      repoId: 'repo-1',
      path: '/src/repo',
      displayName: 'main'
    })
    const tab1 = makeAgentSessionTab({
      id: 'tab-1',
      entityId: 'sess-1',
      worktreeId: checkout.id,
      label: 'First'
    })
    const tab2 = makeAgentSessionTab({
      id: 'tab-2',
      entityId: 'sess-2',
      worktreeId: checkout.id,
      label: 'Second'
    })
    useAppStore.setState({
      repos: [{ id: 'repo-1', path: '/src/repo', displayName: 'repo', badgeColor: '', addedAt: 1 }],
      worktreesByRepo: { 'repo-1': [checkout] },
      activeWorktreeId: checkout.id,
      activeGroupIdByWorktree: { [checkout.id]: 'g-1' },
      unifiedTabsByWorktree: { [checkout.id]: [tab1, tab2] }
    })

    const view = renderTabBar(checkout.id, [tab1, tab2], tab1.id)
    const scroller = view.baseElement.querySelector<HTMLElement>('[data-tab-strip-scroller]')!
    const addButton = view.baseElement.querySelector<HTMLElement>(
      '[data-contextual-tour-target="tab-create-menu"]'
    )!

    expect(view.baseElement.querySelector('[data-pinned-home-slot]')).toBeNull()
    expect(scroller.hasAttribute('data-pinned-home-adjacent')).toBe(false)
    expect(scroller.classList.contains('gap-tab-strip-gap')).toBe(true)
    expect(scroller.classList.contains('pl-tab-strip-inset')).toBe(true)
    expect(scroller.classList.contains('pr-tab-strip-shoulder')).toBe(true)
    expect(scroller.classList.contains('px-tab-strip-inset')).toBe(false)
    expect(addButton.classList.contains('ml-tab-strip-inset')).toBe(false)
    expect(addButton.classList.contains('ml-0.5')).toBe(false)
  })

  it('uses ml-tab-strip-inset on the + button when pinnedCount === 0 and there are no tabs', () => {
    const checkout = makeWorktree({
      id: 'repo-1::/src/repo',
      repoId: 'repo-1',
      path: '/src/repo',
      displayName: 'main'
    })
    useAppStore.setState({
      repos: [{ id: 'repo-1', path: '/src/repo', displayName: 'repo', badgeColor: '', addedAt: 1 }],
      worktreesByRepo: { 'repo-1': [checkout] },
      activeWorktreeId: checkout.id,
      activeGroupIdByWorktree: { [checkout.id]: 'g-1' }
    })

    const view = renderTabBar(checkout.id, [], null)
    const addButton = view.baseElement.querySelector<HTMLElement>(
      '[data-contextual-tour-target="tab-create-menu"]'
    )!

    expect(addButton.classList.contains('ml-tab-strip-inset')).toBe(true)
    expect(addButton.classList.contains('ml-tab-strip-gap')).toBe(false)
  })

  it('uses gap-tab-strip-gap pl-tab-strip-inset pr-tab-strip-shoulder on ChatTabStrip when tabs exist', () => {
    const view = render(
      <TooltipProvider>
        <ChatTabStrip
          label="People"
          tabs={[
            { id: 'dm-1', name: 'Riya', icon: <span /> },
            { id: 'dm-2', name: 'Maya', icon: <span /> }
          ]}
          availableTabs={[]}
          selected="dm-1"
          onSelect={noop}
          onClose={noop}
        />
      </TooltipProvider>
    )

    const tablist = view.baseElement.querySelector<HTMLElement>('[role="tablist"]')!
    expect(tablist.classList.contains('gap-tab-strip-gap')).toBe(true)
    expect(tablist.classList.contains('pl-tab-strip-inset')).toBe(true)
    expect(tablist.classList.contains('pr-tab-strip-shoulder')).toBe(true)
    expect(tablist.classList.contains('px-tab-strip-inset')).toBe(false)

    cleanup()

    const emptyView = render(
      <TooltipProvider>
        <ChatTabStrip
          label="People"
          tabs={[]}
          availableTabs={[]}
          selected=""
          onSelect={noop}
          onClose={noop}
        />
      </TooltipProvider>
    )
    const emptyTablist = emptyView.baseElement.querySelector<HTMLElement>('[role="tablist"]')!
    expect(emptyTablist.classList.contains('pl-tab-strip-inset')).toBe(true)
    expect(emptyTablist.classList.contains('pr-tab-strip-shoulder')).toBe(false)
    expect(emptyTablist.classList.contains('px-tab-strip-inset')).toBe(false)
  })
})
