// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useTranscriptInteractionAnchor } from './use-transcript-interaction-anchor'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.body.replaceChildren()
})

function mount(top: number) {
  const pane = document.createElement('div')
  pane.dataset.nativeChatRoot = ''
  const scroll = document.createElement('div')
  const button = document.createElement('button')
  const dock = document.createElement('div')
  dock.dataset.nativeChatDock = ''
  pane.append(scroll, dock)
  scroll.append(button)
  document.body.append(pane)
  const size = { height: 400, content: 1000 }
  Object.defineProperties(scroll, {
    clientHeight: { configurable: true, get: () => size.height },
    scrollHeight: {
      configurable: true,
      get: () => size.content + (Number.parseFloat(scroll.style.paddingBottom) || 0)
    }
  })
  scroll.scrollTop = top
  const ref = { current: scroll }
  const hook = renderHook((key: string) => useTranscriptInteractionAnchor(ref, key), {
    initialProps: 'first'
  })
  return { scroll, button, dock, size, hook }
}

it.each([600, 570, 200])('holds offset %i across a browser clamp and a growing tail', (top) => {
  const { scroll, button, size, hook } = mount(top)
  button.click()
  size.height += 100
  scroll.scrollTop = Math.min(500, top)
  expect(hook.result.current.preserve()).toBe(true)
  expect(scroll.scrollTop).toBe(top)
  expect(scroll.scrollHeight).toBe(Math.max(1000, top + 500))
  size.content += 180
  hook.result.current.preserve()
  expect(scroll.style.paddingBottom).toBe('')
  expect(scroll.scrollTop).toBe(top)
})

it('yields to a reader, removes spare space as they scroll and resets on a transcript swap', () => {
  const { scroll, button, size, hook } = mount(600)
  button.click()
  size.content -= 80
  hook.result.current.preserve()
  expect(scroll.style.paddingBottom).toBe('80px')
  scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -35 }))
  scroll.scrollTop -= 35
  scroll.dispatchEvent(new Event('scroll'))
  expect(scroll.style.paddingBottom).toBe('45px')
  expect(hook.result.current.preserve()).toBe(false)
  hook.rerender('next')
  expect(scroll.style.paddingBottom).toBe('')
})

it('does not intercept initial positioning, explicit navigation or a window resize', () => {
  const { scroll, size, hook, button } = mount(0)
  size.height -= 100
  expect(hook.result.current.preserve()).toBe(false)
  button.click()
  hook.result.current.reset()
  expect(hook.result.current.preserve()).toBe(false)
  scroll.scrollTop = 700
  scroll.dispatchEvent(new Event('scroll'))
  Object.defineProperty(scroll.parentElement, 'clientHeight', { value: 800 })
  size.height += 40
  expect(hook.result.current.preserve()).toBe(false)
})

it('lets Jump to latest override a settling action', () => {
  const { scroll, size, button, hook } = mount(560)
  button.click()
  size.content -= 100
  hook.result.current.preserve()
  const jump = document.createElement('button')
  jump.dataset.nativeChatJumpLatest = ''
  scroll.parentElement?.append(jump)
  jump.click()
  expect(scroll.style.paddingBottom).toBe('')
  expect(hook.result.current.preserve()).toBe(false)
})

it('never parks the reader in reserved room when the content shrinks past them', () => {
  const { scroll, button, size, hook } = mount(600)
  button.click()
  size.content = 300
  scroll.scrollTop = 0
  expect(hook.result.current.preserve()).toBe(false)
  expect(scroll.scrollTop).toBeLessThan(size.content)
  expect(hook.result.current.endRoom()).toBe(0)
  expect(scroll.style.paddingBottom).toBe('')
})

it.each([
  [300, 0],
  [700, 260]
])(
  'does not hold a stale offset when the dock resizes as content folds to %i',
  async (content, clamped) => {
    const { scroll, dock, size, hook } = mount(600)
    size.height = 440
    size.content = content
    scroll.scrollTop = clamped
    dock.append(document.createElement('div'))
    await new Promise((resolve) => setTimeout(resolve))
    expect(scroll.scrollTop).toBe(clamped)
    expect(hook.result.current.preserve()).toBe(false)
    expect(scroll.scrollTop).toBe(clamped)
    expect(scroll.style.paddingBottom).toBe('')
  }
)

it('still holds the offset when only the dock resizes', async () => {
  const { scroll, dock, size } = mount(600)
  size.height = 440
  scroll.scrollTop = 560
  dock.append(document.createElement('div'))
  await vi.waitFor(() => expect(scroll.scrollTop).toBe(600))
  expect(scroll.style.paddingBottom).toBe('40px')
})

it('releases the position when the bookmarked row unmounts', () => {
  const { scroll, button, size, hook } = mount(600)
  const row = document.createElement('div')
  row.dataset.nativeChatRowKey = 'work'
  row.getBoundingClientRect = () => new DOMRect(0, 0, 600, 200)
  scroll.append(row)
  button.click()
  row.remove()
  size.content = 960
  scroll.scrollTop = 560
  expect(hook.result.current.preserve()).toBe(false)
  expect(scroll.scrollTop).toBe(560)
  expect(scroll.style.paddingBottom).toBe('')
})

it('drops room the content no longer reaches once the interaction settles', () => {
  vi.useFakeTimers()
  const { scroll, button, size, hook } = mount(600)
  button.click()
  size.content = 920
  hook.result.current.preserve()
  expect(hook.result.current.endRoom()).toBe(80)
  size.content = 300
  vi.advanceTimersByTime(600)
  expect(scroll.style.paddingBottom).toBe('')
})

it('keeps the room shorter than the scroller while a tall dock animates away', () => {
  const { scroll, button, dock, size, hook } = mount(600)
  const step = document.createElement('div')
  step.dataset.nativeChatDockAnimating = ''
  step.style.height = '0px'
  Object.defineProperty(step, 'offsetHeight', { value: 300 })
  dock.append(step)
  // A border-box scroller cannot be shorter than its own padding.
  Object.defineProperty(scroll, 'clientHeight', {
    get: () => Math.max(size.height, Number.parseFloat(scroll.style.paddingBottom) || 0)
  })
  button.click()
  size.content = 720
  for (let pass = 0; pass < 5; pass++) {
    expect(hook.result.current.preserve()).toBe(true)
  }
  expect(scroll.scrollTop).toBe(600)
  expect(scroll.clientHeight).toBe(400)
})

it('does not answer its own reserved room when a short transcript folds', async () => {
  const { scroll, button } = mount(20)
  // A transcript shorter than its pane fills it, so reserved room adds nothing to the scroll height.
  Object.defineProperty(scroll, 'scrollHeight', { get: () => 400 })
  button.click()
  button.className = 'closed'
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(scroll.style.paddingBottom).toBe('20px')
})
