import { useEffect, type RefObject } from 'react'
import type { TimelineDrumController } from './timeline-drum-controller'
import type { TimelineTranscript } from './timeline-drum-host'
import type { TimelineDrumWake } from './timeline-drum-wake'

const PAGE_MESSAGES = 10
const WHEEL_LINE_PX = 16
const STEPS: Readonly<Record<string, number>> = {
  ArrowUp: -1,
  ArrowDown: 1,
  PageUp: -PAGE_MESSAGES,
  PageDown: PAGE_MESSAGES
}

/** Follows the transcript's own scrolling, and hands it back when the reader takes it over. */
export function useTimelineTranscriptEvents(
  controllerRef: RefObject<TimelineDrumController | null>,
  transcriptRef: RefObject<TimelineTranscript>
): void {
  useEffect(() => {
    const scroller = transcriptRef.current.scroller()
    if (!scroller) {
      return
    }
    const onScroll = (): void => controllerRef.current?.syncFromScroll()
    const onTake = (): void => controllerRef.current?.readerTookScroll()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    scroller.addEventListener('wheel', onTake, { passive: true })
    scroller.addEventListener('touchmove', onTake, { passive: true })
    scroller.addEventListener('pointerdown', onTake)
    scroller.addEventListener('keydown', onTake)
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      scroller.removeEventListener('wheel', onTake)
      scroller.removeEventListener('touchmove', onTake)
      scroller.removeEventListener('pointerdown', onTake)
      scroller.removeEventListener('keydown', onTake)
    }
  }, [controllerRef, transcriptRef])
}

/** The drum's own wheel, anywhere on its rail: React's listener is passive, and this one keeps the
 *  page still too. */
export function useTimelineDrumWheel(
  drumRef: RefObject<HTMLElement | null>,
  controllerRef: RefObject<TimelineDrumController | null>,
  transcriptRef: RefObject<TimelineTranscript>
): void {
  useEffect(() => {
    const drum = drumRef.current
    if (!drum) {
      return
    }
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) {
        return
      }
      event.preventDefault()
      const page = transcriptRef.current.scroller()?.clientHeight ?? 0
      const unit = event.deltaMode === 1 ? WHEEL_LINE_PX : event.deltaMode === 2 ? page : 1
      controllerRef.current?.wheel(event.deltaY * unit)
    }
    drum.addEventListener('wheel', onWheel, { passive: false })
    return () => drum.removeEventListener('wheel', onWheel)
  }, [controllerRef, drumRef, transcriptRef])
}

/** What keeps the drum awake on its root: the pointer anywhere on the rail, a drag the slider has
 *  captured, and focus inside it, which only the keyboard gives since presses keep focus away. */
export function timelineDrumWakeHandlers(
  wakeRef: RefObject<TimelineDrumWake | null>
): Pick<
  React.HTMLAttributes<HTMLElement>,
  | 'onPointerEnter'
  | 'onPointerLeave'
  | 'onGotPointerCapture'
  | 'onLostPointerCapture'
  | 'onFocus'
  | 'onBlur'
> {
  return {
    onPointerEnter: () => wakeRef.current?.hold('pointer', true),
    onPointerLeave: () => wakeRef.current?.hold('pointer', false),
    onGotPointerCapture: () => wakeRef.current?.hold('press', true),
    onLostPointerCapture: () => wakeRef.current?.hold('press', false),
    onFocus: () => wakeRef.current?.hold('focus', true),
    onBlur: (event) =>
      wakeRef.current?.hold('focus', event.currentTarget.contains(event.relatedTarget))
  }
}

/** The pointer's place on the drum. `axisInset` is the axis's distance from the zone's right edge. */
function placeOf(
  event: React.PointerEvent<HTMLElement>,
  axisInset: number
): { x: number; y: number; inside: boolean } {
  const box = event.currentTarget.getBoundingClientRect()
  const { clientX, clientY } = event
  return {
    x: box.right - axisInset - clientX,
    y: clientY - (box.top + box.height / 2),
    inside:
      clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom
  }
}

/** Pointer and keyboard for the slider. */
export function timelineDrumHandlers(
  controllerRef: RefObject<TimelineDrumController | null>,
  axisInset: number
): Pick<
  React.HTMLAttributes<HTMLElement>,
  | 'onPointerMove'
  | 'onPointerLeave'
  | 'onPointerDown'
  | 'onPointerUp'
  | 'onPointerCancel'
  | 'onKeyDown'
  | 'onBlur'
> {
  const release = (event: React.PointerEvent<HTMLElement>): void =>
    controllerRef.current?.pointerUp(placeOf(event, axisInset).inside)
  return {
    onPointerMove: (event) => {
      if (event.pointerType !== 'touch' || event.buttons !== 0) {
        const { x, y } = placeOf(event, axisInset)
        controllerRef.current?.pointerMove(x, y)
      }
    },
    onPointerLeave: () => controllerRef.current?.pointerLeave(),
    onPointerDown: (event) => {
      if (event.button === 0) {
        event.currentTarget.setPointerCapture(event.pointerId)
        controllerRef.current?.pointerDown(placeOf(event, axisInset).y)
      }
    },
    onPointerUp: release,
    onPointerCancel: release,
    onKeyDown: (event) => {
      const controller = controllerRef.current
      if (!controller || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return
      }
      const step = STEPS[event.key]
      if (step !== undefined) {
        controller.stepBy(step)
      } else if (event.key === 'Home' || event.key === 'End') {
        const end = event.key === 'Home' ? 0 : Number.MAX_SAFE_INTEGER
        controller.jumpTo(end, { preview: true })
      } else {
        return
      }
      event.preventDefault()
      event.stopPropagation()
    },
    onBlur: () => controllerRef.current?.dismissPreview()
  }
}
