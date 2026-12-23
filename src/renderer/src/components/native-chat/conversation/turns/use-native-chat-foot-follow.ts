import { useLayoutEffect, type RefObject } from 'react'
import { joinFrameLoop } from '@/components/agent/status/semantic-loader/animation-frame-loop'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { footOffsetAfterMove, footTargetY, stepFootOffset } from './native-chat-foot-follow'

/** Glides the foot line to its new place when the rows above it grow or shrink. Layout alone places it;
 *  only a transform lags, so row measurement and scroll anchoring never see the motion. */
export function useNativeChatFootFollow(
  footRef: RefObject<HTMLElement | null>,
  isFollowingEnd: () => boolean
): void {
  const reduced = usePrefersReducedMotion()
  useLayoutEffect(() => {
    const foot = footRef.current
    const column = foot?.parentElement
    const scroller = foot?.closest<HTMLElement>('[data-native-chat-scroll]')
    if (reduced || !foot || !column || !scroller || typeof ResizeObserver === 'undefined') {
      return
    }
    let place: { y: number; followingEnd: boolean; width: number } | null = null
    let offset = 0
    const draw = (): void => {
      foot.style.transform = offset === 0 ? '' : `translateY(${offset.toFixed(2)}px)`
    }
    const loop = joinFrameLoop(foot, (seconds) => {
      offset = stepFootOffset(offset, seconds)
      draw()
      return offset !== 0
    })
    // After layout and before paint, so the line is never drawn at the new place first.
    const observer = new ResizeObserver(() => {
      const followingEnd = isFollowingEnd()
      const y = footTargetY({
        contentY: foot.offsetTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
        followingEnd
      })
      const next = { y, followingEnd, width: column.clientWidth }
      // A resized pane rewraps everything and a reader leaving the end changes the frame of reference.
      const comparable =
        place !== null && place.followingEnd === followingEnd && place.width === next.width
      offset = comparable && place !== null ? footOffsetAfterMove(offset, place.y, y) : 0
      place = next
      draw()
      if (offset !== 0) {
        loop.wake()
      }
    })
    observer.observe(column)
    observer.observe(scroller)
    return () => {
      observer.disconnect()
      loop.stop()
      foot.style.transform = ''
    }
  }, [footRef, isFollowingEnd, reduced])
}
