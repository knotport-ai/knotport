import { useLayoutEffect, useRef } from 'react'
import { updateListeningThread, useListening, type ListeningPosition } from './listening-store'

const interactive =
  'button, a, input, textarea, select, [contenteditable], [role="button"], [role="link"], [role="menuitem"]'

export function useListeningDrag(id: string) {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const capsule = ref.current
    const area = capsule?.parentElement
    if (!capsule || !area) {
      return
    }
    // Only the release commits to the chat. Pointer moves never refresh the transcript or Float.
    let position = useListening.getState().threads[id]?.position
    let drag:
      | { pointer: number; x: number; y: number; origin: ListeningPosition; moved: boolean }
      | undefined
    const bounds = () => ({
      x: area.clientWidth - capsule.offsetWidth,
      y: area.clientHeight - capsule.offsetHeight
    })
    const clamp = (point: ListeningPosition, max: ListeningPosition): ListeningPosition => ({
      x: Math.max(0, Math.min(point.x, max.x)),
      y: Math.max(0, Math.min(point.y, max.y))
    })
    const place = (): void => {
      if (!position || !area.clientWidth || !area.clientHeight) {
        capsule.style.removeProperty('transform')
        return
      }
      const { x, y } = clamp(position, bounds())
      capsule.style.transform = `translate3d(${x}px, ${y}px, 0)`
    }
    const save = (next?: ListeningPosition): void => {
      position = next
      place()
      updateListeningThread(id, (thread) => ({ ...thread, position: next }))
    }
    const down = (event: PointerEvent): void => {
      if (
        drag ||
        event.button !== 0 ||
        !event.isPrimary ||
        (event.target instanceof Element && event.target.closest(interactive))
      ) {
        return
      }
      const box = capsule.getBoundingClientRect()
      const pane = area.getBoundingClientRect()
      drag = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        origin: { x: box.left - pane.left, y: box.top - pane.top },
        moved: false
      }
      // Keep double-clicks targeted at the grip when it owns the gesture.
      const grip = event.target instanceof Element && event.target.closest('[data-listening-grip]')
      const target = grip || capsule
      target.setPointerCapture(event.pointerId)
    }
    const move = (event: PointerEvent): void => {
      if (!drag || drag.pointer !== event.pointerId) {
        return
      }
      const dx = event.clientX - drag.x
      const dy = event.clientY - drag.y
      if (!drag.moved && Math.hypot(dx, dy) < 4) {
        return
      }
      drag.moved = true
      capsule.dataset.dragging = 'true'
      position = { x: drag.origin.x + dx, y: drag.origin.y + dy }
      place()
    }
    const end = (event: PointerEvent): void => {
      if (!drag || drag.pointer !== event.pointerId) {
        return
      }
      const moved = drag.moved
      drag = undefined
      delete capsule.dataset.dragging
      if (moved && position) {
        const max = bounds()
        const { x, y } = clamp(position, max)
        save(Math.abs(x - max.x / 2) <= 30 && max.y - y <= 16 ? undefined : { x, y })
      }
    }
    const reset = (event: MouseEvent): void => {
      if (event.target instanceof Element && event.target.closest('[data-listening-grip]')) {
        save()
      }
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(area)
    capsule.addEventListener('pointerdown', down)
    capsule.addEventListener('pointermove', move)
    capsule.addEventListener('pointerup', end)
    capsule.addEventListener('pointercancel', end)
    capsule.addEventListener('lostpointercapture', end)
    capsule.addEventListener('dblclick', reset)
    return () => {
      observer.disconnect()
      capsule.removeEventListener('pointerdown', down)
      capsule.removeEventListener('pointermove', move)
      capsule.removeEventListener('pointerup', end)
      capsule.removeEventListener('pointercancel', end)
      capsule.removeEventListener('lostpointercapture', end)
      capsule.removeEventListener('dblclick', reset)
    }
  }, [id])
  return ref
}
