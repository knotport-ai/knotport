// @vitest-environment happy-dom
import { requestSplitMenu } from './split-menu-request'
import { botPanelPage, fixtureCos } from '@/component-fixtures/fixture-bot-panel'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import * as agentRows from '@/components/agent/launch-menu/use-new-tab-agent-menu-rows'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { DndContext } from '@dnd-kit/core'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Bot } from '../../../../../shared/bot-types'
import TabBar from '../TabBar'

const initial = useAppStore.getState()

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (_target: unknown, method: string) =>
    method === 'session.tabs.terminalShellChoices'
      ? Promise.resolve({ shells: [] })
      : new Promise(() => {})
}))

const defaultBot: Bot = {
  id: 'ask',
  name: 'Ask me anything',
  hostId: 'local',
  folder: 'ask',
  folderWorkspaceId: 'fw-ask',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-ask',
  createdAt: 1,
  updatedAt: 1
}

beforeAll(async () => {
  await import('./TabBarNewTabMenuContent')
})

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
})

afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
  publishBots([])
  useAppStore.setState(initial, true)
  vi.unstubAllGlobals()
})

it('routes AI chat creation on a non-Bot repo checkout through Bots alongside developer tabs with zero standalone workspace agent rows', async () => {
  const checkout = makeWorktree({
    id: 'repo-1::/src/repo',
    repoId: 'repo-1',
    path: '/src/repo',
    displayName: 'main'
  })
  setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
  publishBots([defaultBot])
  useAppStore.setState({
    repos: [{ id: 'repo-1', path: '/src/repo', displayName: 'repo', badgeColor: '', addedAt: 1 }],
    worktreesByRepo: { 'repo-1': [checkout] },
    activeWorktreeId: checkout.id,
    activeGroupIdByWorktree: { [checkout.id]: 'g-1' }
  })

  const view = renderMenu(checkout.id)
  const trigger = view.baseElement.querySelector('[data-contextual-tour-target="tab-create-menu"]')!
  await act(async () => {
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    fireEvent.click(trigger)
  })
  await vi.waitFor(() =>
    expect(view.baseElement.querySelector('[data-bot-global-new-chat="ask"]')).not.toBeNull()
  )

  const menu = view.baseElement.querySelector('[role="menu"]')!
  const menuText = menu.textContent ?? ''
  expect(menuText).toContain('New chat with Ask me anything')
  expect(menu.querySelector('[aria-label="New terminal"]')).not.toBeNull()
  expect(menu.querySelector('[aria-label="New browser tab"]')).not.toBeNull()
  expect(menu.querySelector('[aria-label="New markdown"]')).not.toBeNull()
  expect(menu.querySelector('[aria-label="Open file…"]')).not.toBeNull()
  expect(menuText).not.toMatch(/home chat/i)
  expect(view.baseElement.querySelector('[data-projected-agent-menu-item]')).toBeNull()
})

function renderMenu(workspaceId: string, offerOpenFile = true) {
  const noop = (): void => {}
  return render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <DndContext>
          <TabBar
            tabs={[]}
            activeTabId={null}
            activeTabType="terminal"
            worktreeId={workspaceId}
            groupId="g-1"
            groupActiveTabId={null}
            expandedPaneByTabId={{}}
            showAgentLaunchItems
            onActivate={noop}
            onClose={noop}
            onCloseOthers={noop}
            onCloseToRight={noop}
            onCloseToLeft={noop}
            onNewTerminalTab={noop}
            onNewBrowserTab={noop}
            onNewFileTab={noop}
            onOpenEntry={async () => {}}
            onNewSimulatorTab={noop}
            onOpenFileTab={offerOpenFile ? noop : undefined}
            onSetCustomTitle={noop}
            onSetTabColor={noop}
            onTogglePaneExpand={noop}
          />
        </DndContext>
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

it.each(['split', 'plus'])(
  'opens the complete bot menu for %s with zero layout writes on cancel',
  async (origin) => {
    const page = botPanelPage(true, null)
    const workspaceId = page.activeWorktreeId!
    const agents = ['codex', 'claude', 'antigravity', 'omp', 'gemini'] as const
    vi.spyOn(agentRows, 'useNewTabAgentMenuRows').mockReturnValue({
      state: 'settled',
      rows: agents.map((agent) => ({ kind: 'chat', agent })),
      detection: {
        detectedIds: [...agents],
        isLoading: false,
        detectionFailed: false,
        isRefreshing: false,
        needsServerUpdate: false,
        refresh: async () => []
      }
    })
    setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
    publishBots([{ ...fixtureCos, agent: 'codex' }])
    useAppStore.setState({
      ...page,
      settings: { ...getDefaultSettings('/workspace'), mobileEmulatorEnabled: true }
    })
    const view = renderMenu(workspaceId, false)
    const trigger = view.baseElement.querySelector<HTMLButtonElement>(
      '[data-contextual-tour-target="tab-create-menu"]'
    )!
    const before = useAppStore.getState()

    trigger.focus()
    await act(async () => {
      if (origin === 'split') {
        expect(
          requestSplitMenu({
            worktreeId: workspaceId,
            sourceGroupId: 'g-1',
            splitDirection: 'right'
          })
        ).toBe(true)
      } else {
        fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
        fireEvent.click(trigger)
      }
    })
    await vi.waitFor(() =>
      expect(view.baseElement.querySelector('[data-create-menu]')).not.toBeNull()
    )
    const menu = view.baseElement.querySelector('[data-create-menu]')!
    expect(menu.querySelector('input')?.placeholder).toBe(
      'Search open tabs, history, files, URLs, agents…'
    )
    for (const label of [
      'New chat',
      'New Claude Code chat',
      'New Antigravity chat',
      'New OMP chat',
      'New Gemini chat',
      'Reset chat',
      'starts fresh',
      'Agent settings…'
    ]) {
      expect(menu.textContent).toContain(label)
    }
    expect(
      [...menu.querySelectorAll('[data-create-row-item]')].map((el) =>
        el.getAttribute('data-create-row-item')
      )
    ).toEqual(['terminal', 'browser', 'markdown', 'mobile-emulator'])
    expect(menu.querySelectorAll('.lucide-settings')).toHaveLength(2)
    fireEvent.keyDown(menu, { key: 'Escape' })
    await vi.waitFor(() => expect(view.baseElement.querySelector('[data-create-menu]')).toBeNull())
    const after = useAppStore.getState()
    expect(after.layoutByWorktree).toBe(before.layoutByWorktree)
    expect(after.groupsByWorktree).toBe(before.groupsByWorktree)
    expect(after.unifiedTabsByWorktree).toBe(before.unifiedTabsByWorktree)
    expect(after.activeGroupIdByWorktree).toBe(before.activeGroupIdByWorktree)
    expect(after.rightSidebarOpen).toBe(true)
  }
)
