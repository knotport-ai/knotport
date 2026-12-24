import { useSyncExternalStore } from 'react'
import { APP_RAIL_WIDTH } from '../../components/app-rail/app-rail-layout'

// Room the floating header takes past the rail once the list folds. Kept outside React and off the app root: as an
// inherited custom property there, its first change restyled every element in the window.
let width = 0
const listeners = new Set<() => void>()

function setWidth(next: number): void {
  if (next !== width) {
    width = next
    for (const listener of listeners) {
      listener()
    }
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Tab strips start right of the rail, so they reserve only the header's overhang past it. */
export function useCollapsedSidebarHeaderWidth(): number {
  return useSyncExternalStore(subscribe, () => width)
}

/**
 * Measures the header's control groups, whose size does not depend on the fold, so the room is known before the first
 * one. The row itself is as wide as the list and would report every intermediate width.
 */
export function trackCollapsedSidebarHeaderWidth(row: HTMLElement): () => void {
  const measure = (): void => {
    let total = 0
    for (const group of row.children) {
      total +=
        group.getBoundingClientRect().width +
        (Number.parseFloat(getComputedStyle(group).marginRight) || 0)
    }
    setWidth(Math.max(0, total - APP_RAIL_WIDTH))
  }
  measure()
  const observer = new ResizeObserver(measure)
  for (const group of row.children) {
    observer.observe(group)
  }
  return () => observer.disconnect()
}
