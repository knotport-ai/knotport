// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useTranscriptInteractionAnchor } from './use-transcript-interaction-anchor'

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

function mount(top: number) {
  const pane = document.createElement('div')
  pane.dataset.nativeChatRoot = ''
  const scroll = document.createElement('div')
  const button = document.createElement('button')
  pane.append(scroll)
  scroll.append(button)
  document.body.append(pane)
  const size = { height: 400, content: 1000 }
  Object.defineProperties(scroll, {
    clientHeight: { get: () => size.height },
    scrollHeight: { get: () => size.content + (Number.parseFloat(scroll.style.paddingBottom) || 0) }
  })
  scroll.scrollTop = top
  const ref = { current: scroll }
  const hook = renderHook((key: string) => useTranscriptInteractionAnchor(ref, key), {
    initialProps: 'first'
  })
  return { scroll, button, size, hook }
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
