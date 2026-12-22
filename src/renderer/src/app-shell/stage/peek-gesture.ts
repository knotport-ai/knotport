import { acquireWebviewsDragPassthrough } from '@/components/browser-pane/host-guest/drag/webview-drag-passthrough'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import {
  movePeekFrame,
  readPeekViewport,
  resizePeekFrame,
  savePeekFrame,
  usePeekFrame,
  type PeekEdge
} from './peek-frame'

const NO_DRAG_SELECTOR =
  'button, a, input, textarea, select, [contenteditable="true"], [role="button"], [role="tab"], [role="menuitem"], [data-tab-id], [data-client-hosted-browser-row-id]'

/** The sheet's tab strip when the press landed on an empty part of it, otherwise null. */
export function peekDragStrip(sheet: HTMLElement, target: EventTarget): HTMLElement | null {
  // Portaled menus bubble through React but sit outside the sheet's DOM.
  if (!(target instanceof Element) || !sheet.contains(target) || target.closest(NO_DRAG_SELECTOR)) {
    return null
  }
  return target.closest<HTMLElement>('[data-tab-group-strip-id]')
}

/** Follows one pointer until release and returns a function that ends the gesture early. */
export function startPeekGesture({
  sheet,
  grip,
  edge,
  pointerId,
  startX,
  startY,
  onActive,
  onEnd
}: {
  sheet: HTMLElement
  grip: HTMLElement
  /** Null moves the sheet. */
  edge: PeekEdge | null
  pointerId: number
  startX: number
  startY: number
  onActive: () => void
  onEnd: () => void
}): () => void {
  const { left, top, width, height } = sheet.getBoundingClientRect()
  const start = { left, top, width, height }
  const before = usePeekFrame.getState().saved
  let active = false
  let ended = false

  const follow = (event: PointerEvent): void => {
    const dx = event.clientX - startX
    const dy = event.clientY - startY
    if (!active) {
      if (dx === 0 && dy === 0) {
        return
      }
      active = true
      onActive()
    }
    const viewport = readPeekViewport()
    savePeekFrame(
      edge
        ? resizePeekFrame(start, edge, dx, dy, viewport)
        : movePeekFrame(start, dx, dy, viewport),
      viewport
    )
  }
  const onMove = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) {
      return
    }
    // A release outside the window can arrive as a buttonless move instead of pointerup.
    if (event.buttons === 0) {
      end()
      return
    }
    follow(event)
  }
  const onUp = (event: PointerEvent): void => {
    if (event.pointerId === pointerId) {
      follow(event)
      end()
    }
  }
  const onLost = (event: PointerEvent): void => {
    if (event.pointerId === pointerId) {
      end()
    }
  }
  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      end()
    }
  }
  // Escape takes back the gesture; without this it would also dismiss the sheet.
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') {
      return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    usePeekFrame.setState({ saved: before })
    end()
  }
  const end = (): void => {
    if (ended) {
      return
    }
    ended = true
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onLost)
    window.removeEventListener('pointerdown', onLost, true)
    window.removeEventListener('blur', end)
    grip.removeEventListener('lostpointercapture', onLost)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    removeAppKeyListener('keydown', onKeyDown)
    try {
      if (grip.hasPointerCapture(pointerId)) {
        grip.releasePointerCapture(pointerId)
      }
    } catch {
      // Chromium may already have dropped capture when the sheet unmounts.
    }
    releaseGuests()
    onEnd()
  }

  // A page under the first fast move would take the pointer before capture starts.
  const releaseGuests = acquireWebviewsDragPassthrough()
  try {
    grip.setPointerCapture(pointerId)
  } catch {
    // The pointer may already be up; the window listeners still end the gesture.
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onLost)
  // A new press of the same pointer proves its release was missed.
  window.addEventListener('pointerdown', onLost, true)
  window.addEventListener('blur', end)
  grip.addEventListener('lostpointercapture', onLost)
  document.addEventListener('visibilitychange', onVisibilityChange)
  addAppKeyListener('keydown', onKeyDown, { first: true })
  return end
}
