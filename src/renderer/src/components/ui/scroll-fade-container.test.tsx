// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ScrollFadeContainer } from './scroll-fade-container'

let content = 800
let resized: (() => void)[] = []
const disconnect = vi.fn()

beforeEach(() => {
  content = 800
  resized = []
  disconnect.mockClear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized.push(callback)
      }
      observe(): void {}
      disconnect = disconnect
    }
  )
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => content)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const row = (): HTMLElement => screen.getByRole('list')
const fades = (): string[] => [
  row().style.getPropertyValue('--scroll-fade-left'),
  row().style.getPropertyValue('--scroll-fade-right')
]

it('fades from the first paint, and follows a scroll', () => {
  const onScroll = vi.fn()
  render(<ScrollFadeContainer role="list" className="flex" onScroll={onScroll} />)
  expect(row().className).toBe('flex')
  expect(fades()).toEqual(['0px', '24px'])
  row().scrollLeft = 500
  fireEvent.scroll(row())
  expect(fades()).toEqual(['24px', '0px'])
  expect(onScroll).toHaveBeenCalledOnce()
})

it('follows its size, and stops once it is gone', () => {
  const { unmount } = render(<ScrollFadeContainer role="list" />)
  content = 300
  act(() => resized.forEach((callback) => callback()))
  expect(fades()).toEqual(['0px', '0px'])
  expect(row().hasAttribute('data-scroll-fade')).toBe(false)
  disconnect.mockClear()
  unmount()
  expect(disconnect).toHaveBeenCalled()
})

it('asks again what must stay clear whenever its content changes', () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 300, 40)
  )
  const { rerender } = render(<ScrollFadeContainer role="list" keepClear={() => null} />)
  expect(fades()).toEqual(['0px', '24px'])
  rerender(<ScrollFadeContainer role="list" keepClear={() => ({ left: 200, right: 305 })} />)
  expect(fades()).toEqual(['0px', '0px'])
})
