import { useCallback, useEffect, useState } from 'react'
import type { PanZoomSize } from '../../../../../shared/document-preview/pan-zoom-view'

const sizeOf = (canvas: HTMLElement): PanZoomSize => ({
  width: canvas.clientWidth,
  height: canvas.clientHeight
})

/** Keeps the size it had when nothing changed, so a re-attached canvas costs no render. */
const resized =
  (canvas: HTMLElement) =>
  (current: PanZoomSize | null): PanZoomSize | null =>
    current?.width === canvas.clientWidth && current.height === canvas.clientHeight
      ? current
      : sizeOf(canvas)

/** The pan-zoom canvas and its inner size, kept current as it resizes. The canvas is measured as
 *  it attaches, before the first paint: a resize observer reports a frame later, which would paint
 *  the content unplaced and a zoom readout at 0%. */
export function useCanvasSize(): {
  canvas: HTMLDivElement | null
  setCanvas: (canvas: HTMLDivElement | null) => void
  size: PanZoomSize | null
} {
  // State, not a ref: a dialog's portal canvas mounts after its owner's first effects.
  const [canvas, setCanvasState] = useState<HTMLDivElement | null>(null)
  const [size, setSize] = useState<PanZoomSize | null>(null)
  // An inline ref detaches and reattaches every render, so detaching keeps the size.
  const setCanvas = useCallback((next: HTMLDivElement | null) => {
    setCanvasState(next)
    if (next) {
      setSize(resized(next))
    }
  }, [])
  useEffect(() => {
    if (!canvas) {
      return
    }
    const observer = new ResizeObserver(() => setSize(resized(canvas)))
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [canvas])
  return { canvas, setCanvas, size: canvas ? size : null }
}
