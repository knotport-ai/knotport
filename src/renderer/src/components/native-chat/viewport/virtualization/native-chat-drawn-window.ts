import type { Virtualizer } from '@tanstack/react-virtual'

type RowVirtualizer = Virtualizer<HTMLDivElement, Element>

/** What the transcript draws from the virtualizer: which rows, and the blank space around them. */
export type DrawnWindow = {
  indexes: readonly number[]
  /** The blank space above each row, then the one below the last. */
  blanks: readonly number[]
}

/** Below what a browser can draw; summed row sizes differ by rounding alone. */
const SAME_PX = 0.01

export function readDrawnWindow(virtualizer: RowVirtualizer): DrawnWindow {
  const { scrollMargin } = virtualizer.options
  // Also tells the virtualizer where the list it has measured ends, as a render would.
  const listEnd = virtualizer.getTotalSize() + scrollMargin
  const items = virtualizer.getVirtualItems()
  let end = scrollMargin
  const blanks = items.map((item) => {
    const blank = Math.max(0, item.start - end)
    end = item.end
    return blank
  })
  return {
    indexes: items.map((item) => item.index),
    blanks: [...blanks, Math.max(0, listEnd - end)]
  }
}

function sameDrawing(before: DrawnWindow, after: DrawnWindow): boolean {
  return (
    before.indexes.length === after.indexes.length &&
    before.indexes.every((index, position) => index === after.indexes[position]) &&
    before.blanks.every((blank, at) => Math.abs(blank - (after.blanks[at] ?? 0)) < SAME_PX)
  )
}

/**
 * Mounted rows own their height, so one growing moves everything after it without the list. The virtualizer still
 * reports each growth and each start and end of a scroll: a streaming reply rendered every mounted row on each new line.
 * Reports that leave the drawn window as it is go to `onHeld` instead of a render.
 */
export function renderOnlyDrawnChanges(
  virtualizer: RowVirtualizer,
  drawn: DrawnWindow,
  onHeld: () => void
): void {
  const { onChange } = virtualizer.options
  virtualizer.options.onChange = (instance, sync) => {
    if (sameDrawing(drawn, readDrawnWindow(instance))) {
      onHeld()
      return
    }
    onChange?.(instance, sync)
  }
}
