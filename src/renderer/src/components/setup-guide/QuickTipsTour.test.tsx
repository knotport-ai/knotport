// @vitest-environment happy-dom
import { cleanup, render, screen, fireEvent, act } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { QuickTipsEntry } from './QuickTipsEntry'
import { QuickTourInvitation } from './QuickTourInvitation'
import SetupGuideModal from './SetupGuideModal'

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
      <button data-contextual-tour-target="tab-create-menu">New chat</button>
      <div data-native-chat-root="">
        <QuickTourInvitation />
        <div data-native-chat-composer-scope="test">
          <ul data-native-chat-starter-prompts="">
            <li>
              <button>Plan a task</button>
            </li>
          </ul>
          <div className="native-chat-composer-card">
            <textarea data-native-chat-prompt-editor="" aria-label="Message" />
            <button data-size="composer-model">Model</button>
          </div>
          <span>Folder</span>
        </div>
      </div>
      <button data-activity-item-id="bot-activity">Home</button>
      <SetupGuideModal />
    </>
  )
}

it('keeps the first focused chat clear and remembers invitation dismissal independently of replay', () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const rect = new DOMRect(0, 50, 620, 220)
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue(
    Object.assign([rect], { item: (index: number) => (index === 0 ? rect : null) })
  )
  const view = mount()
  fireEvent.focus(window)
  expect(screen.queryByText('Start a draft')).toBeNull()
  expect(screen.getByText('Take a quick tour')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('Dismiss tour invitation'))
  expect(document.activeElement).toBe(screen.getByRole('textbox'))
  view.unmount()
  mount()
  expect(screen.queryByText('Take a quick tour')).toBeNull()
  fireEvent.click(screen.getByText('Quick tips'))
  expect(screen.getByText('Start a draft')).toBeTruthy()
  fireEvent.click(screen.getByText('Skip'))
  expect(screen.queryByText('Start a draft')).toBeNull()
})

it('marks only the four inner controls and removes each highlight on advance or completion', () => {
  const { container } = mount()
  const editor = screen.getByRole('textbox')
  const card = editor.parentElement!
  const scope = card.parentElement!
  vi.spyOn(scope, 'getBoundingClientRect').mockReturnValue(new DOMRect(320, 600, 620, 250))
  vi.spyOn(HTMLElement.prototype, 'checkVisibility').mockReturnValue(true)
  const controls = [
    card,
    screen.getByText('Model'),
    screen.getByText('New chat'),
    screen.getByText('Home')
  ]
  for (const control of controls) {
    vi.spyOn(control, 'getBoundingClientRect').mockReturnValue(new DOMRect(336, 720, 588, 80))
  }
  fireEvent.click(screen.getByText('Take a quick tour'))
  expect(document.activeElement).toBe(editor)
  const titles = ['Start a draft', 'Choose a model', 'Start a second chat', 'Check Home']
  for (const [index, title] of titles.entries()) {
    expect(screen.getByText(title)).toBeTruthy()
    expect(screen.getByText(`${index + 1} of 4`)).toBeTruthy()
    expect([...container.querySelectorAll('[data-quick-tip-target]')]).toEqual([controls[index]])
    expect(document.querySelector('[data-quick-tips]')?.parentElement).toBe(document.body)
    expect(document.body.children).toHaveLength(2)
    fireEvent.click(screen.getByText(index === 3 ? 'Done' : 'Next'))
  }
  expect(document.querySelector('[data-quick-tip-target], [data-quick-tips]')).toBeNull()
})

it('closes on editing a draft, choosing a starter, or pressing Escape', () => {
  mount()
  fireEvent.click(screen.getByText('Take a quick tour'))
  fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Hi' } })
  expect(screen.queryByText('Start a draft')).toBeNull()
  fireEvent.click(screen.getByText('Quick tips'))
  fireEvent.click(screen.getByText('Plan a task'))
  expect(screen.queryByText('Start a draft')).toBeNull()
  fireEvent.click(screen.getByText('Hide'))
  expect(screen.queryByText('Quick tips')).toBeNull()
  act(() =>
    useAppStore.getState().openModal('setup-guide', { guide: 'chat', telemetrySource: 'help_menu' })
  )
  fireEvent.click(screen.getByText('Next'))
  fireEvent.click(screen.getByText('Back'))
  expect(screen.getByText('Start a draft')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByText('Start a draft')).toBeNull()
})
