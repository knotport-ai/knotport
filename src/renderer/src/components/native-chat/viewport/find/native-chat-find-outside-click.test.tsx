// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useContext, useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { Tab } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  NativeChatViewTabContext,
  releaseNativeChatViewTabs
} from '../../pane/ownership/native-chat-view-memory'
import { TimelineLinkProvider } from '../timeline/TimelineLinkProvider'
import { TimelineLinkContext } from '../timeline/timeline-link'
import { NativeChatFindBar } from './NativeChatFindBar'
import { useNativeChatFind } from './use-native-chat-find'

vi.mock('@/store', async () => {
  const { create } = await import('zustand')
  return { useAppStore: create(() => ({ unifiedTabsByWorktree: {}, keybindings: {} })) }
})

const TAB_ACTIVE = { tabId: 'tab-active', worktreeId: 'wt-1', conversation: 'claude:active' }
const TAB_HIDDEN = { tabId: 'tab-hidden', worktreeId: 'wt-1', conversation: 'claude:hidden' }

function FakeTimelineDrum({ label = 'Search and filter' }: { label?: string }) {
  const link = useContext(TimelineLinkContext)
  const capRef = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const cap = capRef.current
    if (!link || !cap) {
      return
    }
    link.link.update({
      drum: {
        items: [],
        cap,
        readingIndex: () => 0,
        jumpTo: () => {},
        settleOn: () => {}
      }
    })
    return () => link.link.update({ drum: null })
  }, [link])

  return (
    <div data-timeline-drum="" className="pointer-events-none">
      <div data-timeline-rail="" data-testid="linked-drum-rail" />
      <div role="slider" aria-label="Chat timeline" data-testid="linked-drum-slider" />
      <button
        ref={capRef}
        type="button"
        data-timeline-search=""
        aria-label={label}
        aria-expanded={link?.searchOpen ?? false}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => (link?.searchOpen ? link.closeSearch() : link?.openSearch?.())}
      >
        <svg data-testid="search-toggle-icon" />
      </button>
    </div>
  )
}

function ChatPane({
  tab,
  isVisible = true,
  withDrum = true,
  composerFocus
}: {
  tab: typeof TAB_ACTIVE
  isVisible?: boolean
  withDrum?: boolean
  composerFocus?: () => boolean
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef({ focus: composerFocus ?? (() => false) })
  const listRef = useRef({ revealFindMatch: () => {} })
  const find = useNativeChatFind(true, rootRef, composerRef, listRef)

  return (
    <NativeChatViewTabContext value={tab}>
      <div ref={rootRef} tabIndex={-1} onKeyDownCapture={find.onKeyDownCapture}>
        <TimelineLinkProvider find={find} chatKey={tab.conversation}>
          <button type="button" data-testid={`previous-focus-${tab.tabId}`}>
            Previous control
          </button>
          <button type="button" onClick={() => find.open?.()}>
            {`Open Find ${tab.tabId}`}
          </button>
          <div data-native-chat-scroll="">
            <div data-native-chat-transcript-column="">
              <p data-testid={`transcript-${tab.tabId}`}>Hello world transcript</p>
              <button type="button" data-testid={`outside-button-${tab.tabId}`}>
                Outside action
              </button>
            </div>
          </div>
          {withDrum ? <FakeTimelineDrum /> : null}
          {find.isOpen ? <NativeChatFindBar find={find} isVisible={isVisible} /> : null}
        </TimelineLinkProvider>
      </div>
    </NativeChatViewTabContext>
  )
}

beforeEach(() => {
  useAppStore.setState({
    unifiedTabsByWorktree: {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: view memory reads only tab ids.
      [TAB_ACTIVE.worktreeId]: [{ id: TAB_ACTIVE.tabId }, { id: TAB_HIDDEN.tabId }] as Tab[]
    }
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  releaseNativeChatViewTabs([TAB_ACTIVE.tabId, TAB_HIDDEN.tabId])
})

describe('NativeChatFindBar outside-click dismissal', () => {
  it('closes on outside pointerdown (left or right click) and stays open on inside clicks', () => {
    render(<ChatPane tab={TAB_ACTIVE} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open Find tab-active' }))
    const bar = screen.getByRole('search')
    const input = screen.getByRole('textbox', { name: 'Find in chat' })

    // Clicking inside the bar (input, status area, filter chip, right-click on input) keeps it open.
    fireEvent.pointerDown(input, { button: 0 })
    fireEvent.pointerDown(input, { button: 2 })
    fireEvent.pointerDown(bar, { button: 0 })
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Files' }), { button: 0 })
    expect(screen.getByRole('search')).toBe(bar)

    // Left-clicking outside dismisses the bar.
    fireEvent.pointerDown(screen.getByTestId('transcript-tab-active'), { button: 0 })
    expect(screen.queryByRole('search')).toBeNull()

    // Right-clicking outside also dismisses the bar cleanly.
    fireEvent.click(screen.getByRole('button', { name: 'Open Find tab-active' }))
    expect(screen.getByRole('search')).toBeTruthy()
    fireEvent.pointerDown(screen.getByTestId('transcript-tab-active'), { button: 2 })
    expect(screen.queryByRole('search')).toBeNull()
  })

  it('toggles closed once via the linked drum search button without closing and reopening', () => {
    render(<ChatPane tab={TAB_ACTIVE} />)
    const previous = screen.getByTestId('previous-focus-tab-active')
    previous.focus()
    const toggle = screen.getByRole('button', { name: 'Search and filter' })

    // Open via the drum search toggle button (keepFocus mouseDown leaves previous active).
    fireEvent.pointerDown(toggle, { button: 0 })
    fireEvent.mouseDown(toggle, { button: 0 })
    fireEvent.click(toggle)
    expect(screen.getByRole('search')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Find in chat' }))

    // Click the icon inside the toggle button: pointerdown must not close early and cause click to reopen.
    const icon = screen.getByTestId('search-toggle-icon')
    fireEvent.pointerDown(icon, { button: 0 })
    expect(screen.getByRole('search')).toBeTruthy()
    fireEvent.mouseDown(icon, { button: 0 })
    fireEvent.click(toggle)
    expect(screen.queryByRole('search')).toBeNull()
    // Toggling closed via the search button preserves focus restoration.
    expect(document.activeElement).toBe(previous)
  })

  it('keeps the popover open when interacting with its linked drum, but closes on another pane drum', () => {
    render(
      <div>
        <ChatPane tab={TAB_ACTIVE} />
        <div data-timeline-drum="" data-testid="other-pane-drum">
          <div data-timeline-rail="" data-testid="other-pane-drum-rail" />
          <button type="button" data-timeline-search="" data-testid="other-pane-drum-search">
            Other search
          </button>
        </div>
      </div>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open Find tab-active' }))
    expect(screen.getByRole('search')).toBeTruthy()

    // Interacting with this pane's linked drum rail and slider keeps the popover open.
    fireEvent.pointerDown(screen.getByTestId('linked-drum-rail'), { button: 0 })
    fireEvent.pointerDown(screen.getByTestId('linked-drum-slider'), { button: 0 })
    expect(screen.getByRole('search')).toBeTruthy()

    // Clicking a drum in a different split pane counts as outside and closes this popover.
    fireEvent.pointerDown(screen.getByTestId('other-pane-drum-rail'), { button: 0 })
    expect(screen.queryByRole('search')).toBeNull()

    // Reopen and verify clicking another pane's drum search button also closes this popover.
    fireEvent.click(screen.getByRole('button', { name: 'Open Find tab-active' }))
    expect(screen.getByRole('search')).toBeTruthy()
    fireEvent.pointerDown(screen.getByTestId('other-pane-drum-search'), { button: 0 })
    expect(screen.queryByRole('search')).toBeNull()
  })

  it('does not close a hidden tab retained find bar when clicking in the active tab', () => {
    const view = render(
      <div>
        <ChatPane tab={TAB_ACTIVE} isVisible />
        <ChatPane tab={TAB_HIDDEN} isVisible />
      </div>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open Find tab-hidden' }))
    expect(screen.getAllByRole('search')).toHaveLength(1)

    // Hide the second tab while keeping its find bar mounted in retained state.
    view.rerender(
      <div>
        <ChatPane tab={TAB_ACTIVE} isVisible />
        <ChatPane tab={TAB_HIDDEN} isVisible={false} />
      </div>
    )

    fireEvent.pointerDown(screen.getByTestId('transcript-tab-active'), { button: 0 })
    expect(screen.getAllByRole('search')).toHaveLength(1)
  })

  it('does not steal focus on outside click, while X and Escape still restore focus', () => {
    const composerFocus = vi.fn(() => true)
    render(<ChatPane tab={TAB_ACTIVE} composerFocus={composerFocus} />)
    const previous = screen.getByTestId('previous-focus-tab-active')
    const outsideButton = screen.getByTestId('outside-button-tab-active')

    // Open while previous control has focus, then dismiss via outside click on another button.
    previous.focus()
    fireEvent.click(screen.getByRole('button', { name: 'Open Find tab-active' }))
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Find in chat' }))

    // Simulate real pointer sequence: pointerdown closes without restoring focus, then clicked button takes focus.
    fireEvent.pointerDown(outsideButton, { button: 0 })
    expect(screen.queryByRole('search')).toBeNull()
    expect(document.activeElement).not.toBe(previous)
    expect(composerFocus).not.toHaveBeenCalled()
    outsideButton.focus()
    expect(document.activeElement).toBe(outsideButton)

    // Dismissing via the X button preserves focus restoration.
    previous.focus()
    fireEvent.click(screen.getByRole('button', { name: 'Open Find tab-active' }))
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Find in chat' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('search')).toBeNull()
    expect(document.activeElement).toBe(previous)

    // Dismissing via Escape preserves focus restoration.
    previous.focus()
    fireEvent.click(screen.getByRole('button', { name: 'Open Find tab-active' }))
    const input = screen.getByRole('textbox', { name: 'Find in chat' })
    expect(document.activeElement).toBe(input)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('search')).toBeNull()
    expect(document.activeElement).toBe(previous)
  })
})
