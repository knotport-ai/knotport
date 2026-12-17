// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { useNativeChatTranscriptResize } from './use-native-chat-transcript-resize'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('holds a character across wrap and reversal, yields to reader input, and preserves bottom following', () => {
  vi.useFakeTimers()
  let aligning = false
  let resize = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect() {}
    }
  )
  const viewport = document.createElement('div')
  const paragraph = document.createElement('p')
  const text = document.createTextNode('A long paragraph.')
  paragraph.append(text)
  viewport.append(paragraph)
  let width = 600
  let top = 200
  viewport.scrollTop = 1000
  Object.defineProperty(viewport, 'clientWidth', { get: () => width })
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, 400))
  const caret = vi.fn(() => ({ offsetNode: text, offset: 1 }))
  const previous = document.caretPositionFromPoint
  Reflect.set(document, 'caretPositionFromPoint', caret)
  const range = document.createRange()
  const rects = () => [new DOMRect(0, top, 0, 16)]
  Reflect.set(range, 'getClientRects', rects)
  vi.spyOn(document, 'createRange').mockReturnValue(range)
  const followingRef = { current: false }
  const restoreScrollOffset = vi.fn((offset: number) => {
    top += viewport.scrollTop - offset
    viewport.scrollTop = offset
  })
  const scrollToEndWhenMeasurable = vi.fn()
  try {
    renderHook(() =>
      useNativeChatTranscriptResize({
        scrollRef: { current: viewport },
        contentRef: { current: paragraph },
        isVisibleRef: { current: true },
        followingRef,
        isAlignPending: () => aligning,
        restoreScrollOffset,
        scrollToEndWhenMeasurable,
        observeResize: () => {},
        syncScrollState: () => null
      })
    )
    const toggle = useAppStore.getState().toggleSidebar
    toggle()
    width = 800
    top -= 100
    resize()
    expect(viewport.scrollTop).toBe(900)
    const probes = caret.mock.calls.length
    toggle()
    width = 600
    top += 100
    resize()
    expect(viewport.scrollTop).toBe(1000)
    expect(caret).toHaveBeenCalledTimes(probes)
    toggle()
    viewport.dispatchEvent(new WheelEvent('wheel'))
    width = 800
    top -= 100
    resize()
    expect(restoreScrollOffset).toHaveBeenCalledTimes(2)
    toggle()
    vi.advanceTimersByTime(500)
    // A search jump after the disclosure, followed by an unrelated window resize.
    viewport.scrollTop = 450
    top = 650
    width = 600
    resize()
    expect(viewport.scrollTop).toBe(450)
    expect(restoreScrollOffset).toHaveBeenCalledTimes(2)
    top = 200
    toggle()
    aligning = true
    width = 700
    top = 190
    resize()
    expect(restoreScrollOffset).toHaveBeenCalledTimes(2)
    followingRef.current = true
    toggle()
    width = 600
    resize()
    expect(scrollToEndWhenMeasurable).toHaveBeenCalledOnce()
    expect(restoreScrollOffset).toHaveBeenCalledTimes(2)
  } finally {
    Reflect.set(document, 'caretPositionFromPoint', previous)
  }
})
