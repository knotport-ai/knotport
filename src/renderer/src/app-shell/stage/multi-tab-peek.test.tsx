// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useAppStore } from '@/store'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppChromeLayout } from '../chrome/use-app-chrome-layout'
import { useSpatialBudget } from './use-spatial-budget'
import { StageContext } from './stage-context'
import { StageTabActions } from './StageTabActions'
import { useStagePreferences } from './stage-preference'
import { resolveHttpLinkBrowserPlacement } from '@/lib/browser/navigation/http-link-browser-placement'
import {
  buildBrowserPage,
  buildWorkspaceFromPage
} from '@/store/slices/browser/pages/browser-page-records'
import { RetainedBrowserPaneOverlayLayer } from '@/components/browser-pane/assemble-chrome/BrowserPaneOverlayLayer'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'

vi.mock('@/components/browser-pane/assemble-chrome/browser-workspace-pane', () => ({
  default: () => <webview data-guest="" />
}))
vi.mock('@/components/browser-pane/extension-side-panel/BrowserExtensionSidePanelDock', () => ({
  BrowserExtensionSidePanelDock: () => null
}))
vi.mock('@/components/bots/people/use-viewed-teammate-name', () => ({
  useViewedTeammateName: () => null
}))

const initial = useAppStore.getInitialState()
const workspace = 'work'
function Harness() {
  const stage = useSpatialBudget(useAppChromeLayout())
  const active = useAppStore((s) => {
    const id = s.groupsByWorktree[workspace]?.find((g) => g.id === stage.groupId)?.activeTabId
    return s.unifiedTabsByWorktree[workspace]?.find((tab) => tab.id === id)
  })
  return (
    <StageContext value={stage}>
      <TooltipProvider>
        <output>{stage.mode}</output>
        {stage.groupId ? (
          <StageTabActions stage={stage} groupId={stage.groupId} active={active} />
        ) : null}
        <RetainedBrowserPaneOverlayLayer
          worktreeId={workspace}
          isWorktreeActive
          mountEligible
          windowLayer
        />
      </TooltipProvider>
    </StageContext>
  )
}
function open(name: string): Tab {
  const page = buildBrowserPage(name, workspace, `https://example.org/${name}`)
  const browser = buildWorkspaceFromPage(name, workspace, page, [page.id])
  const state = useAppStore.getState()
  const placement = resolveHttpLinkBrowserPlacement(state, workspace)
  useAppStore.setState({
    browserTabsByWorktree: { work: [...(state.browserTabsByWorktree.work ?? []), browser] },
    browserPagesByWorkspace: { ...state.browserPagesByWorkspace, [name]: [page] }
  })
  const tab = state.createUnifiedTab(workspace, 'browser', { ...placement, entityId: name })
  state.focusGroup(workspace, tab.groupId)
  return tab
}
function current(groupId: string) {
  return useAppStore.getState().groupsByWorktree.work.find((group) => group.id === groupId)
}
const guest = (name: string) =>
  document.querySelector(`[data-browser-overlay-tab-id="${name}"] [data-guest]`)
beforeEach(() => {
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('api', {
    ui: { onBrowserPagePointerDown: () => () => {} },
    browser: { onGuestEscape: () => () => {} }
  })
  useAppStore.setState({
    activeWorktreeId: workspace,
    activeWorkspaceKey: `worktree:${workspace}`,
    activeView: 'terminal',
    rightSidebarOpen: true,
    sidebarWidth: 258
  })
  initial.createUnifiedTab(workspace, 'agent-session', {
    entityId: 'chat',
    agentSessionAgent: 'codex'
  })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
  useStagePreferences.setState(new Map(), true)
  vi.unstubAllGlobals()
})

it('reuses the preview group for links, switches and docks both live guests, then collapses only on last close', () => {
  const first = open('one')
  const { container } = render(<Harness />)
  const mode = () => container.querySelector('output')?.textContent
  expect(mode()).toBe('peek')
  const firstView = guest('one')
  expect(firstView).toBeTruthy()
  let second!: Tab
  act(() => {
    second = open('two')
  })
  expect(second.groupId).toBe(first.groupId)
  const secondView = guest('two')
  expect(secondView).toBeTruthy()
  expect(current(first.groupId)?.activeTabId).toBe(second.id)
  expect(secondView?.closest('[data-browser-peek]')).toBeTruthy()
  act(() => initial.activateTab(first.id))
  expect(guest('one')).toBe(firstView)
  expect(firstView?.closest('[data-browser-peek]')).toBeTruthy()
  const order = [first.id, second.id]
  for (const [action, next] of [
    ['Dock side by side', 'dock'],
    ['Floating preview', 'peek']
  ]) {
    fireEvent.click(screen.getByRole('button', { name: action }))
    expect(mode()).toBe(next)
    expect(current(first.groupId)).toMatchObject({ activeTabId: first.id, tabOrder: order })
    expect(guest('one')).toBe(firstView)
    expect(guest('two')).toBe(secondView)
  }
  act(() => initial.activateTab(second.id))
  act(() => {
    initial.closeUnifiedTab(second.id)
  })
  expect(current(first.groupId)).toMatchObject({ activeTabId: first.id, tabOrder: [first.id] })
  expect(mode()).toBe('peek')
  expect(guest('one')).toBe(firstView)
  act(() => {
    initial.closeUnifiedTab(first.id)
  })
  expect(mode()).toBe('inline')
  expect(current(first.groupId)).toBeUndefined()
  expect(useAppStore.getState().rightSidebarOpen).toBe(true)
})

it('dismisses a sheet without closing tabs and reopens the same group on the next foreground link', () => {
  const one = open('one')
  const two = open('two')
  const { container } = render(<Harness />)
  const mode = () => container.querySelector('output')?.textContent
  const previous = guest('two')
  const close = screen.getByRole('button', { name: 'Close (Esc)' })
  expect(close.textContent).not.toContain('Esc')
  fireEvent.click(close)
  expect(mode()).toBe('parked')
  expect(current(one.groupId)?.tabOrder).toEqual([one.id, two.id])
  act(() => {
    open('three')
  })
  expect(mode()).toBe('peek')
  expect(current(one.groupId)?.tabOrder).toHaveLength(3)
  expect(guest('two')).toBe(previous)
})

it('keeps browser content mounted when switching to a terminal in the same floating group', () => {
  const first = open('one')
  const { container } = render(<Harness />)
  const before = guest('one')
  expect(before).toBeTruthy()
  act(() => {
    initial.createUnifiedTab(workspace, 'terminal', {
      targetGroupId: first.groupId,
      entityId: 'shell'
    })
  })
  expect(container.querySelector('output')?.textContent).toBe('peek')
  expect(guest('one')).toBe(before)
  expect(before?.closest('[data-browser-peek]')).toBeNull()
  act(() => initial.activateTab(first.id))
  expect(before?.closest('[data-browser-peek]')).toBeTruthy()
  expect(guest('one')).toBe(before)
})
