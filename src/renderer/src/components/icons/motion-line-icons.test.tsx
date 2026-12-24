// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Bell, Globe } from './motion-line-icons'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function render(element: React.ReactElement): void {
  act(() => root.render(element))
}

/** Long enough for the shared clock to ask for the frame an icon's first step is due in. */
const ONE_STEP_MS = 50

function hoverButton(): void {
  container.querySelector('button')?.dispatchEvent(new Event('pointerenter'))
  vi.advanceTimersByTime(ONE_STEP_MS)
}

it('draws on the 24 px grid at the requested size and stays decorative', () => {
  render(<Bell size={15} strokeWidth="1.75" absoluteStrokeWidth className="shrink-0" />)

  const svg = container.querySelector('svg')
  expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24')
  expect(svg?.getAttribute('width')).toBe('15')
  expect(svg?.getAttribute('aria-hidden')).toBe('true')
  expect(svg?.classList.contains('shrink-0')).toBe(true)
  expect(svg?.querySelector('[stroke-width="1.75"]')).not.toBeNull()
})

it('plays from the surrounding button, but not inside a still list or for a looping motion', () => {
  const frame = vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1)

  render(
    <div data-kubai-still="">
      <button type="button">
        <Bell />
      </button>
    </div>
  )
  hoverButton()
  render(
    <button type="button">
      <Globe />
    </button>
  )
  hoverButton()
  expect(frame).not.toHaveBeenCalled()

  render(
    <button type="button">
      <Bell />
    </button>
  )
  hoverButton()
  expect(frame).toHaveBeenCalled()
})

it('stops playing when reduced motion is turned on while the icon is mounted', () => {
  const frame = vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1)
  const listeners = new Set<(event: { matches: boolean }) => void>()
  const media = {
    matches: false,
    addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) =>
      listeners.delete(listener)
  }
  vi.stubGlobal('matchMedia', () => media)

  render(
    <button type="button">
      <Bell />
    </button>
  )
  act(() => listeners.forEach((listener) => listener({ matches: true })))
  hoverButton()

  expect(frame).not.toHaveBeenCalled()
})
