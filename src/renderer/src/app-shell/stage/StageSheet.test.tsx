// @vitest-environment happy-dom
import { useEffect } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { isWebviewDragPassthroughActive } from '@/components/browser-pane/host-guest/drag/webview-drag-passthrough'
import { PEEK_MARGIN, usePeekFrame, type PeekFrame } from './peek-frame'
import { StageSheet } from './StageSheet'

const initialFrame: PeekFrame = { left: 200, top: 100, width: 800, height: 600 }
const mounted = vi.fn()
const behind = vi.fn()

function Page() {
  useEffect(() => mounted(), [])
  return <div data-testid="page" />
}

function Sheet({ peek = true }: { peek?: boolean }) {
  return (
    <StageSheet peek={peek} style={{ flex: 1 }}>
      <div data-tab-group-strip-id="g">
        <div data-tab-id="one">
          <span data-testid="tab">Tab</span>
          <button data-testid="tab-close">x</button>
        </div>
        <button data-testid="new-tab">+</button>
        <div data-testid="empty" />
        <button data-testid="dock">
          <svg data-testid="dock-icon" />
        </button>
      </div>
      <input data-testid="address" />
      <Page />
    </StageSheet>
  )
}

const sheet = () => document.querySelector<HTMLElement>('[data-stage-peek]')!
const shield = () => document.querySelector('[data-peek-shield]')
const grip = (edge: string) => document.querySelector<HTMLElement>(`[data-peek-edge="${edge}"]`)!
const at = (clientX: number, clientY: number, buttons = 1) => ({
  pointerId: 1,
  button: 0,
  buttons,
  clientX,
  clientY
})
const shown = () => {
  const { left, top, width, height } = sheet().style
  return [left, top, width, height].map(Number.parseFloat)
}
function resizeWindow(width: number, height: number): void {
  vi.stubGlobal('innerWidth', width)
  vi.stubGlobal('innerHeight', height)
  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

beforeEach(() => {
  vi.stubGlobal('innerWidth', 1200)
  vi.stubGlobal('innerHeight', 800)
  // happy-dom has no layout: report the inline frame, or the centered one from the style sheet.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const read = (key: keyof PeekFrame) => Number.parseFloat(this.style[key]) || initialFrame[key]
    return new DOMRect(read('left'), read('top'), read('width'), read('height'))
  })
})
afterEach(() => {
  cleanup()
  usePeekFrame.setState({ saved: null })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  mounted.mockClear()
  behind.mockClear()
  expect(isWebviewDragPassthroughActive()).toBe(false)
})

it('moves by an empty part of the tab strip and shields pages until release', () => {
  const view = render(<Sheet />)
  fireEvent.pointerDown(view.getByTestId('empty'), at(500, 110))
  expect(isWebviewDragPassthroughActive()).toBe(true)
  fireEvent.pointerMove(window, at(560, 90))
  expect(shield()?.getAttribute('data-peek-shield')).toBe('move')
  expect(shown()).toEqual([260, 80, 800, 600])
  fireEvent.pointerMove(window, at(520, 130))
  expect(shown()).toEqual([220, 120, 800, 600])
  fireEvent.pointerUp(window, at(530, 130, 0))
  expect(shown()).toEqual([230, 120, 800, 600])
  expect(shield()).toBeNull()
  expect(isWebviewDragPassthroughActive()).toBe(false)
  fireEvent.pointerMove(window, at(900, 500))
  expect(shown()).toEqual([230, 120, 800, 600])
  expect(mounted).toHaveBeenCalledTimes(1)
})

it.each(['tab', 'tab-close', 'new-tab', 'dock', 'dock-icon', 'address', 'page'])(
  'leaves a press on the %s to its owner',
  (id) => {
    const view = render(<Sheet />)
    fireEvent.pointerDown(view.getByTestId(id), at(500, 110))
    expect(isWebviewDragPassthroughActive()).toBe(false)
    fireEvent.pointerMove(window, at(600, 200))
    expect(usePeekFrame.getState().saved).toBeNull()
  }
)

it('ignores other buttons, and pointers other than the one that started the drag', () => {
  const view = render(<Sheet />)
  fireEvent.pointerDown(view.getByTestId('empty'), { ...at(500, 110), button: 2 })
  expect(isWebviewDragPassthroughActive()).toBe(false)
  fireEvent.pointerDown(view.getByTestId('empty'), at(500, 110))
  fireEvent.pointerMove(window, { ...at(700, 300), pointerId: 2 })
  fireEvent.pointerUp(window, { ...at(700, 300, 0), pointerId: 2 })
  expect(usePeekFrame.getState().saved).toBeNull()
  expect(isWebviewDragPassthroughActive()).toBe(true)
  fireEvent.pointerUp(window, at(500, 110, 0))
})

it.each([
  ['n', [200, 120, 800, 580]],
  ['s', [200, 100, 800, 620]],
  ['e', [200, 100, 810, 600]],
  ['w', [210, 100, 790, 600]],
  ['ne', [200, 120, 810, 580]],
  ['nw', [210, 120, 790, 580]],
  ['se', [200, 100, 810, 620]],
  ['sw', [210, 100, 790, 620]]
])('resizes from %s with pages shielded', (edge, expected) => {
  render(<Sheet />)
  fireEvent.pointerDown(grip(edge), at(300, 300))
  expect(isWebviewDragPassthroughActive()).toBe(true)
  fireEvent.pointerMove(window, at(310, 320))
  expect(shield()?.getAttribute('data-peek-shield')).toBe(edge)
  expect(shown()).toEqual(expected)
  fireEvent.pointerUp(window, at(310, 320, 0))
  expect(shield()).toBeNull()
})

it('stays open when a gesture is released outside, and hides that click from its ancestors', () => {
  const view = render(
    <div onClick={behind} onPointerDown={behind}>
      <Sheet />
    </div>
  )
  fireEvent.pointerDown(grip('w'), at(200, 300))
  fireEvent.pointerMove(window, at(20, 300))
  // The shield, not the app behind the sheet, is what a release out there lands on.
  expect(shield()).toBeTruthy()
  fireEvent.pointerUp(window, at(20, 300, 0))
  // Pointer capture sends the closing click to the grip.
  fireEvent.click(grip('w'))
  expect(behind).not.toHaveBeenCalled()
  expect(shown()[0]).toBe(20)
  fireEvent.pointerDown(view.getByTestId('empty'), at(500, 110))
  fireEvent.pointerUp(window, at(1190, 790, 0))
  expect(sheet()).toBeTruthy()
})

it('refits when the window shrinks and comes back when it grows', () => {
  const view = render(<Sheet />)
  fireEvent.pointerDown(view.getByTestId('empty'), at(500, 110))
  fireEvent.pointerUp(window, at(600, 110, 0))
  expect(shown()).toEqual([300, 100, 800, 600])
  resizeWindow(1000, 800)
  expect(shown()).toEqual([1000 - PEEK_MARGIN - 800, 100, 800, 600])
  resizeWindow(1200, 800)
  expect(shown()).toEqual([300, 100, 800, 600])
})

it('keeps the frame and the mounted page across dock and dismissal', () => {
  const view = render(<Sheet />)
  fireEvent.pointerDown(grip('e'), at(1000, 300))
  fireEvent.pointerUp(window, at(900, 300, 0))
  view.rerender(<Sheet peek={false} />)
  expect(sheet()).toBeNull()
  expect(document.querySelector('[data-peek-edge]')).toBeNull()
  expect(view.getByTestId('page').parentElement?.style.width).toBe('')
  view.rerender(<Sheet />)
  expect(shown()).toEqual([200, 100, 700, 600])
  expect(mounted).toHaveBeenCalledTimes(1)
})

it('returns input to pages when a gesture is interrupted', () => {
  const view = render(<Sheet />)
  const begin = () => {
    fireEvent.pointerDown(view.getByTestId('empty'), at(500, 110))
    fireEvent.pointerMove(window, at(510, 110))
    expect(shield()).toBeTruthy()
  }
  for (const interrupt of [
    () => fireEvent.pointerMove(window, at(900, 110, 0)),
    () => fireEvent.pointerCancel(window, at(900, 110)),
    () => fireEvent.blur(window),
    () => view.rerender(<Sheet peek={false} />)
  ]) {
    begin()
    interrupt()
    expect(shield()).toBeNull()
    expect(isWebviewDragPassthroughActive()).toBe(false)
  }
})

it('takes back the gesture on Escape instead of letting the sheet close', () => {
  const view = render(<Sheet />)
  fireEvent.pointerDown(view.getByTestId('empty'), at(500, 110))
  fireEvent.pointerMove(window, at(560, 90))
  const dismiss = vi.fn()
  window.addEventListener('keydown', dismiss)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  window.removeEventListener('keydown', dismiss)
  expect(dismiss).not.toHaveBeenCalled()
  expect(usePeekFrame.getState().saved).toBeNull()
  expect(shield()).toBeNull()
})
