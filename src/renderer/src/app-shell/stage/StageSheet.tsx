import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { fitPeekFrame, usePeekFrame, type PeekEdge } from './peek-frame'
import { peekDragStrip, startPeekGesture } from './peek-gesture'

// Corners come last so they win where they overlap the edges.
const EDGES: readonly PeekEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

function onWindowResize(listener: () => void): () => void {
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}

/**
 * Holds the secondary group. While floating, its tab strip moves it and its edges resize it.
 * The page is anchored to this element, so following the frame needs no bounds sync of its own.
 */
export function StageSheet({
  peek,
  style,
  children
}: {
  peek: boolean
  style: React.CSSProperties
  children: React.ReactNode
}): React.JSX.Element {
  const sheetRef = useRef<HTMLDivElement>(null)
  const endGestureRef = useRef<(() => void) | null>(null)
  const [grabbed, setGrabbed] = useState<PeekEdge | 'move' | null>(null)
  const saved = usePeekFrame((state) => (peek ? state.saved : null))
  const width = useSyncExternalStore(onWindowResize, () => window.innerWidth)
  const height = useSyncExternalStore(onWindowResize, () => window.innerHeight)
  const frame = saved ? fitPeekFrame(saved, { width, height }) : null

  // Docking, dismissing or unmounting mid-drag must give pages their input back.
  useEffect(() => (peek ? () => endGestureRef.current?.() : undefined), [peek])

  const begin = (
    event: React.PointerEvent<HTMLElement>,
    grip: HTMLElement,
    edge: PeekEdge | null
  ): void => {
    const sheet = sheetRef.current
    if (!sheet || endGestureRef.current) {
      return
    }
    endGestureRef.current = startPeekGesture({
      sheet,
      grip,
      edge,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      onActive: () => setGrabbed(edge ?? 'move'),
      onEnd: () => {
        endGestureRef.current = null
        setGrabbed(null)
      }
    })
  }

  return (
    <div
      ref={sheetRef}
      data-stage-peek={peek ? '' : undefined}
      data-paints-over-native-views={peek ? '' : undefined}
      className="flex min-w-0 min-h-0 overflow-hidden"
      style={frame ? { ...style, ...frame, right: 'auto', bottom: 'auto', margin: 0 } : style}
      onPointerDown={(event) => {
        if (!peek || event.button !== 0 || event.defaultPrevented) {
          return
        }
        const strip = peekDragStrip(event.currentTarget, event.target)
        if (strip) {
          begin(event, strip, null)
        }
      }}
    >
      {children}
      {/* The page is portaled above the sheet, so its grab strips have to be as well. */}
      {peek
        ? createPortal(
            <div data-peek-grips="" aria-hidden="true">
              {EDGES.map((edge) => (
                <div
                  key={edge}
                  data-peek-edge={edge}
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    if (event.button === 0) {
                      event.preventDefault()
                      begin(event, event.currentTarget, edge)
                    }
                  }}
                  // A release outside the sheet still clicks the captured strip; nothing behind it should hear that.
                  onClick={(event) => event.stopPropagation()}
                />
              ))}
              {grabbed ? <div data-peek-shield={grabbed} /> : null}
            </div>,
            document.body
          )
        : null}
    </div>
  )
}
