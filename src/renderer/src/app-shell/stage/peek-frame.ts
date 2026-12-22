import { create } from 'zustand'

export type PeekFrame = { left: number; top: number; width: number; height: number }
export type PeekViewport = { width: number; height: number }
export type PeekEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** Narrower than this and the tab strip, address bar and sheet controls start to collapse. */
export const PEEK_MIN_WIDTH = 480
export const PEEK_MIN_HEIGHT = 320
/** Room around the sheet, so every outer grab strip stays inside the window. */
export const PEEK_MARGIN = 8
/** Keeps the sheet clear of the app titlebar and the native window controls (--app-header-height). */
export const PEEK_SAFE_TOP = 36
/** The least of the sheet left on screen when it hangs below the window: its whole tab strip. */
export const PEEK_HEADER_REACH = 48

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function limits(viewport: PeekViewport) {
  const maxWidth = Math.max(0, viewport.width - PEEK_MARGIN * 2)
  const maxHeight = Math.max(0, viewport.height - PEEK_SAFE_TOP - PEEK_MARGIN)
  return {
    maxWidth,
    maxHeight,
    minWidth: Math.min(PEEK_MIN_WIDTH, maxWidth),
    minHeight: Math.min(PEEK_MIN_HEIGHT, maxHeight),
    right: viewport.width - PEEK_MARGIN,
    bottom: viewport.height - PEEK_MARGIN,
    lowestTop: Math.max(PEEK_SAFE_TOP, viewport.height - PEEK_HEADER_REACH)
  }
}

/** Follow the pointer sideways within the window; the bottom may hang below it, the tab strip may not. */
export function movePeekFrame(
  start: PeekFrame,
  dx: number,
  dy: number,
  viewport: PeekViewport
): PeekFrame {
  const limit = limits(viewport)
  const width = clamp(start.width, limit.minWidth, limit.maxWidth)
  return {
    left: clamp(start.left + dx, PEEK_MARGIN, limit.right - width),
    top: clamp(start.top + dy, PEEK_SAFE_TOP, limit.lowestTop),
    width,
    height: clamp(start.height, limit.minHeight, limit.maxHeight)
  }
}

/** Move only the grabbed edges; the opposite ones stay where they are at every limit. */
export function resizePeekFrame(
  start: PeekFrame,
  edge: PeekEdge,
  dx: number,
  dy: number,
  viewport: PeekViewport
): PeekFrame {
  const limit = limits(viewport)
  let { left, top } = start
  let right = start.left + start.width
  let bottom = start.top + start.height
  if (edge.includes('w')) {
    left = clamp(left + dx, Math.max(PEEK_MARGIN, right - limit.maxWidth), right - limit.minWidth)
  } else if (edge.includes('e')) {
    right = clamp(right + dx, left + limit.minWidth, limit.right)
  }
  if (edge.includes('n')) {
    top = clamp(
      top + dy,
      Math.max(PEEK_SAFE_TOP, bottom - limit.maxHeight),
      bottom - limit.minHeight
    )
  } else if (edge.includes('s')) {
    bottom = clamp(bottom + dy, top + limit.minHeight, limit.bottom)
  }
  return { left, top, width: right - left, height: bottom - top }
}

/** `overhang` is how far the user left the sheet below the window, so a shorter window hides no more of it. */
type SavedPeekFrame = PeekFrame & { overhang: number }

/** Fit a saved frame to the current window without changing it, so a larger window restores it. */
export function fitPeekFrame(saved: SavedPeekFrame, viewport: PeekViewport): PeekFrame {
  const limit = limits(viewport)
  const width = clamp(saved.width, limit.minWidth, limit.maxWidth)
  const height = clamp(saved.height, limit.minHeight, limit.maxHeight)
  const lowestTop = Math.min(limit.lowestTop, limit.bottom - height + saved.overhang)
  return {
    left: clamp(saved.left, PEEK_MARGIN, limit.right - width),
    top: clamp(saved.top, PEEK_SAFE_TOP, lowestTop),
    width,
    height
  }
}

export function readPeekViewport(): PeekViewport {
  return { width: window.innerWidth, height: window.innerHeight }
}

/** One frame per app window for this session; null keeps the centered size from stage.css. */
export const usePeekFrame = create<{ saved: SavedPeekFrame | null }>(() => ({ saved: null }))

export function savePeekFrame(frame: PeekFrame, viewport: PeekViewport): void {
  const overhang = Math.max(0, frame.top + frame.height - (viewport.height - PEEK_MARGIN))
  usePeekFrame.setState({ saved: { ...frame, overhang } })
}
