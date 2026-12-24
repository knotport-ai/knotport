// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import * as snapshot from './card-snapshot'
import { armCardExitWarmup, resetCardExitWarmup } from './exit-warmup'

afterEach(() => {
  resetCardExitWarmup()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function hover(el: Element): void {
  el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
}

it('pictures the first card the pointer rests on once, in idle time, and then stops listening', () => {
  const idle = vi.fn((run: () => void) => {
    run()
    return 1
  })
  vi.stubGlobal('requestIdleCallback', idle)
  const paint = vi.spyOn(snapshot, 'snapshotCard').mockImplementation(() => {
    throw new Error('no canvas here')
  })
  const other = document.createElement('p')
  const card = document.createElement('div')
  card.setAttribute('data-exit-motion-item', 'card')
  const button = document.createElement('button')
  card.append(button)
  document.body.append(other, card)

  armCardExitWarmup()
  armCardExitWarmup()
  hover(other)
  expect(idle).not.toHaveBeenCalled()
  // A failed warm-up is silent: the real close reports its own.
  expect(() => hover(button)).not.toThrow()
  expect(paint).toHaveBeenCalledTimes(1)
  expect(paint.mock.calls[0]![0]).toBe(card)
  hover(button)
  expect(idle).toHaveBeenCalledTimes(1)
  vi.unstubAllGlobals()
})
