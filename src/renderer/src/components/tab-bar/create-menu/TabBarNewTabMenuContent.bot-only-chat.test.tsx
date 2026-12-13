// @vitest-environment happy-dom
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

  const noop = (): void => {}
  const view = render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <DndContext>
          <TabBar
            tabs={[]}
            activeTabId={null}
            activeTabType="terminal"
            worktreeId={checkout.id}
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
            onOpenFileTab={noop}
            onSetCustomTitle={noop}
            onSetTabColor={noop}
            onTogglePaneExpand={noop}
          />
        </DndContext>
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )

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
