// @vitest-environment happy-dom
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useScrollFollow } from './use-scroll-follow'

afterEach(cleanup)

function mount(endRoom?: () => number) {
  const viewport = document.createElement('div')
  document.body.append(viewport)
  const size = { height: 400, content: 2000 }
  let offset = 0
  Object.defineProperties(viewport, {
    clientWidth: { value: 600 },
    clientHeight: { get: () => size.height },
    scrollHeight: { get: () => size.content },
    scrollTop: {
      get: () => offset,
      set: (next: number) => {
        offset = Math.max(0, Math.min(next, size.content - size.height))
      }
    }
  })
  const ref = { current: viewport }
  const follow = renderHook(() => useScrollFollow({ scrollRef: ref, endRoom }))
  return { ...follow, viewport, size }
}

it('uses keyboard intent and leaves the reader in history during a layout clamp', () => {
  const { viewport, size, result, rerender } = mount()
  fireEvent.keyDown(viewport, { key: 'PageUp', cancelable: true })
  const held = viewport.scrollTop
  expect(held).toBeLessThan(1600)
  expect(result.current.showJump).toBe(true)

  size.content = held + size.height
  fireEvent.scroll(viewport)
  size.content += 300
  rerender()
  expect(viewport.scrollTop).toBe(held)

  fireEvent.keyDown(viewport, { key: 'End', cancelable: true })
  expect(viewport.scrollTop + size.height).toBe(size.content)
  size.content += 200
  rerender()
  expect(viewport.scrollTop + size.height).toBe(size.content)
})

it('follows through a programmatic offset and a composer resize, then yields to a scrollbar drag', () => {
  const { viewport, size, result, rerender } = mount()
  viewport.scrollTop -= 200
  fireEvent.scroll(viewport)
  size.height -= 60
  rerender()
  expect(viewport.scrollTop + size.height).toBe(size.content)

  fireEvent.pointerDown(viewport, { pointerType: 'mouse', clientX: 610 })
  viewport.scrollTop -= 270
  fireEvent.scroll(viewport)
  fireEvent.pointerUp(viewport, { pointerType: 'mouse' })
  const held = viewport.scrollTop
  size.content += 300
  rerender()
  expect(viewport.scrollTop).toBe(held)
  expect(result.current.showJump).toBe(true)

  act(() => result.current.resume())
  expect(viewport.scrollTop + size.height).toBe(size.content)
})

it('measures Jump to latest from the content end instead of the reserved room', () => {
  let room = 0
  const { viewport, size, result } = mount(() => room)
  act(() => result.current.pause())
  expect(result.current.showJump).toBe(false)

  // The content folds above a held reader, and reserved room makes up the rest of the range.
  size.content = 1300
  room = 700
  size.content += room
  expect(viewport.scrollTop + size.height).toBe(size.content)
  act(() => result.current.sync())
  expect(result.current.showJump).toBe(true)

  // At the content end, the room below is not unread content.
  viewport.scrollTop = 900
  act(() => result.current.sync())
  expect(result.current.showJump).toBe(false)
})
