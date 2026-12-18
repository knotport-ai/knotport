// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { StageContext, type WindowStage } from '@/app-shell/stage/stage-context'
import { useAppStore } from '@/store'
import {
  buildBrowserPage,
  buildWorkspaceFromPage
} from '@/store/slices/browser/pages/browser-page-records'
import { RetainedBrowserPaneOverlayLayer } from './BrowserPaneOverlayLayer'
import { canDismissPeek } from '@/app-shell/stage/StageTabActions'

vi.mock('./browser-workspace-pane', () => ({ default: () => <webview data-test-guest="" /> }))
vi.mock('../extension-side-panel/BrowserExtensionSidePanelDock', () => ({
  BrowserExtensionSidePanelDock: () => null
}))
vi.mock('@/components/bots/people/use-viewed-teammate-name', () => ({
  useViewedTeammateName: () => null
}))
const initial = useAppStore.getState()
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  useAppStore.setState(initial, true)
})

it('retains one window-level guest across dock, peek and back, and only handles Escape in peek', () => {
  const guestEscape = vi.fn(() => () => {})
  vi.stubGlobal('api', {
    ui: { onBrowserPagePointerDown: () => () => {} },
    browser: { onGuestEscape: guestEscape }
  })
  const worktreeId = 'w'
  const page = buildBrowserPage('browser', worktreeId, 'https://example.org')
  const browser = buildWorkspaceFromPage('browser', worktreeId, page, [page.id])
  const chat = initial.createUnifiedTab(worktreeId, 'agent-session', {
    entityId: 'chat',
    agentSessionAgent: 'codex'
  })
  const tab = initial.createUnifiedTab(worktreeId, 'browser', {
    entityId: browser.id,
    split: { sourceGroupId: chat.groupId, splitDirection: 'right' }
  })
  useAppStore.setState({
    browserTabsByWorktree: { w: [browser] },
    browserPagesByWorkspace: { browser: [page] }
  })
  const stage: WindowStage = {
    worktreeId,
    groupId: tab.groupId,
    mode: 'peek',
    available: 1200,
    inspectorLimit: 760,
    fits: true,
    rightSidebarOpen: true,
    prefer: vi.fn()
  }
  const pane = (mode: WindowStage['mode']) => (
    <StageContext value={{ ...stage, mode }}>
      <RetainedBrowserPaneOverlayLayer
        worktreeId={worktreeId}
        isWorktreeActive
        mountEligible
        windowLayer
      />
    </StageContext>
  )
  const view = render(pane('peek'))
  const guest = document.querySelector('[data-test-guest]')
  expect(guest).toBeTruthy()
  expect(guest?.closest('[data-browser-peek]')).toBeTruthy()
  const parent = guest?.parentElement
  view.rerender(pane('dock'))
  expect(guest?.closest('[data-browser-peek]')).toBeNull()
  expect(document.querySelector('[data-test-guest]')).toBe(guest)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(stage.prefer).not.toHaveBeenCalled()
  view.rerender(pane('peek'))
  expect(guest?.parentElement).toBe(parent)
  expect(document.querySelector('[data-test-guest]')).toBe(guest)
  expect(guest?.closest('[data-browser-peek]')).toBeTruthy()
  act(() => {
    fireEvent.keyDown(window, { key: 'Escape' })
  })
  expect(stage.prefer).toHaveBeenCalledWith('parked')
  expect(useAppStore.getState().activeGroupIdByWorktree[worktreeId]).toBe(chat.groupId)
  expect(guest?.parentElement).toBe(parent)
  view.rerender(pane('parked'))
  expect(guest?.closest('[data-browser-peek]')).toBeNull()
  view.rerender(pane('peek'))
  expect(document.querySelector('[data-test-guest]')).toBe(guest)
})

it('leaves consumed events, IME, held keys, and non-Escape chords to their owners', () => {
  for (const init of [
    { repeat: true },
    { isComposing: true },
    { altKey: true },
    { metaKey: true },
    { ctrlKey: true }
  ]) {
    expect(canDismissPeek(new KeyboardEvent('keydown', { key: 'Escape', ...init }))).toBe(false)
  }
  const used = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
  used.preventDefault()
  expect(canDismissPeek(used)).toBe(false)
  expect(canDismissPeek(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(false)
})
