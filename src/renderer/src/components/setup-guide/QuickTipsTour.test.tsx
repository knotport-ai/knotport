// @vitest-environment happy-dom
import { cleanup, render, screen, fireEvent, act } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { QuickTipsEntry } from './QuickTipsEntry'
import SetupGuideModal from './SetupGuideModal'
import { chatTips, moreTips } from './chat-tips'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function mount() {
  vi.stubGlobal('api', { ui: { set: vi.fn().mockResolvedValue(undefined) } })
  useAppStore.setState({
    persistedUIReady: true,
    workspaceSessionReady: true,
    activeView: 'terminal'
  })
  return render(
    <>
      <QuickTipsEntry />
      <SetupGuideModal />
    </>
  )
}

it('starts from the sidebar, visits all examples and finishes without a setup modal', () => {
  mount()
  fireEvent.click(screen.getByText('Quick tips'))
  expect(screen.getByText('Ask Superagent')).toBeTruthy()
  fireEvent.click(screen.getByText('Next'))
  expect(screen.getByText('Switch models')).toBeTruthy()
  fireEvent.click(screen.getByText('Back'))
  for (const steps of [chatTips, moreTips]) {
    for (const [i, [title]] of steps.entries()) {
      expect(screen.getByText(title)).toBeTruthy()
      expect(screen.getByText(/Example ·/)).toBeTruthy()
      expect(screen.queryByText(/terminal|\bCLI\b|attach a file/i)).toBeNull()
      if (i + 1 < steps.length) {
        fireEvent.click(screen.getByText('Next'))
      }
    }
    fireEvent.click(screen.getByText(steps === chatTips ? 'More' : 'Finish'))
  }
  expect(screen.queryByText('Skip tour')).toBeNull()
})

it('supports skip, hide, help menu replay and Escape', () => {
  mount()
  fireEvent.click(screen.getByText('Quick tips'))
  fireEvent.click(screen.getByText('Skip tour'))
  fireEvent.click(screen.getByText('Hide'))
  expect(screen.queryByText('Quick tips')).toBeNull()
  act(() =>
    useAppStore.getState().openModal('setup-guide', { guide: 'chat', telemetrySource: 'help_menu' })
  )
  expect(screen.getByText('Ask Superagent')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByText('Ask Superagent')).toBeNull()
})

it('waits for Chat, starts once and respects dismissal on remount', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const view = mount()
  expect(screen.queryByText('Ask Superagent')).toBeNull()
  const composer = document.createElement('div')
  composer.dataset.nativeChatComposerScope = 'test'
  Object.defineProperty(composer, 'getClientRects', { value: () => [new DOMRect(20, 50, 250, 50)] })
  view.container.append(composer)
  expect(await screen.findByText('Ask Superagent')).toBeTruthy()
  fireEvent.click(screen.getByText('Skip tour'))
  view.unmount()
  mount()
  expect(screen.queryByText('Ask Superagent')).toBeNull()
})
