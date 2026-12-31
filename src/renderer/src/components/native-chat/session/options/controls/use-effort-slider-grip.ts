import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

type Grip = { pointerId: number; slider: HTMLElement }

/**
 * The one pointer that holds the effort slider's thumb, and the stop letting go would pick. A second
 * pointer is ignored until the first lets go. `inputKey` names what the slider can be set to: when that
 * changes, or the slider goes away, the drag ends without picking anything.
 */
export function useEffortSliderGrip(onLetGo: () => void, inputKey: string | null) {
  const grip = useRef<Grip | null>(null)
  const [held, setHeld] = useState<number | null>(null)

  const letGo = useCallback(
    (pointerId: number): void => {
      if (grip.current?.pointerId === pointerId) {
        grip.current = null
        onLetGo()
        setHeld(null)
      }
    },
    [onLetGo]
  )

  // Capture taken back before the browser grants it is lost without an event, and the pointer then goes
  // up somewhere else. The slider's own handlers run first, so this finds only a drag they never ended.
  const holding = held !== null
  useEffect(() => {
    if (!holding) {
      return
    }
    const onEnd = (event: PointerEvent): void => letGo(event.pointerId)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
    return () => {
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }
  }, [holding, letGo])

  useLayoutEffect(
    () => () => {
      const current = grip.current
      if (!current) {
        return
      }
      letGo(current.pointerId)
      if (current.slider.hasPointerCapture(current.pointerId)) {
        current.slider.releasePointerCapture(current.pointerId)
      }
    },
    [letGo, inputKey]
  )

  return {
    held,
    setHeld,
    letGo,
    isHeld: (): boolean => grip.current !== null,
    isHeldBy: (pointerId: number): boolean => grip.current?.pointerId === pointerId,
    take: (pointerId: number, slider: HTMLElement, stop: number): void => {
      slider.setPointerCapture(pointerId)
      grip.current = { pointerId, slider }
      setHeld(stop)
    }
  }
}
