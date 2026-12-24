import type { Virtualizer } from '@tanstack/react-virtual'
import { expect, it, vi } from 'vitest'
import { readDrawnWindow, renderOnlyDrawnChanges } from './native-chat-drawn-window'

type Row = { index: number; start: number; end: number }

function fakeVirtualizer(rows: Row[], total: number) {
  const render = vi.fn<(instance: unknown, sync: boolean) => void>()
  const virtualizer = {
    rows,
    total,
    options: { scrollMargin: 0, onChange: render },
    getVirtualItems: () => virtualizer.rows,
    getTotalSize: () => virtualizer.total
  }
  const held = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the code under test reads only the members defined above.
  const typed = virtualizer as unknown as Virtualizer<HTMLDivElement, Element>
  renderOnlyDrawnChanges(typed, readDrawnWindow(typed), held)
  return {
    virtualizer,
    render,
    held,
    report: () => virtualizer.options.onChange(virtualizer, false)
  }
}

it('renders nothing while mounted rows grow, however much', () => {
  const { virtualizer, render, held, report } = fakeVirtualizer(
    [
      { index: 4, start: 400, end: 500 },
      { index: 5, start: 516, end: 600 }
    ],
    600
  )
  virtualizer.rows = [
    { index: 4, start: 400, end: 540 },
    { index: 5, start: 556, end: 900 }
  ]
  virtualizer.total = 900
  report()
  expect(render).not.toHaveBeenCalled()
  expect(held).toHaveBeenCalledOnce()
})

it('renders when other rows come into the window or the space around them changes', () => {
  const row = { index: 4, start: 400, end: 500 }
  const moved = fakeVirtualizer([row], 900)
  moved.virtualizer.rows = [{ index: 5, start: 400, end: 500 }]
  moved.report()
  expect(moved.render).toHaveBeenCalledOnce()
  const above = fakeVirtualizer([row], 900)
  above.virtualizer.rows = [{ index: 4, start: 380, end: 480 }]
  above.virtualizer.total = 880
  above.report()
  expect(above.render).toHaveBeenCalledOnce()
  const below = fakeVirtualizer([row], 900)
  below.virtualizer.total = 950
  below.report()
  expect(below.render).toHaveBeenCalledOnce()
})
