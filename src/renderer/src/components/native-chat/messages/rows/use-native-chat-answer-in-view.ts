// Closed updates that open on an answer can be longer than the view, and a chat following its end would
// carry the answer off the top. This lands on the answered update as a jump to it does, unless it shows
// anyway, the end followed or not, or the reader moves first.
import { useEffectEvent, useLayoutEffect, type RefObject } from 'react'
import type { NativeChatToolRunScroll } from '../../viewport/scroll/native-chat-transcript-scroll-context'
import {
  FOLDED_RAIL_TOP_CLEARANCE_PX,
  settleFoldLanding
} from '../../viewport/navigation/use-native-chat-rail-jump-landing'

const READER_MOVES = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const

const scrollRootOf = (element: Element | null): HTMLDivElement | null =>
  element?.closest<HTMLDivElement>('[data-native-chat-scroll]') ?? null

/** Whether any of a fold shows in its chat's view. */
export function isNativeChatFoldInView(fold: HTMLElement | null): boolean {
  const root = scrollRootOf(fold)
  if (!fold || !root || root.clientHeight === 0) {
    return false
  }
  const view = root.getBoundingClientRect()
  const box = fold.getBoundingClientRect()
  return box.bottom > view.top && box.top < view.bottom
}

export function useNativeChatAnswerInView(
  foldRef: RefObject<HTMLElement | null>,
  /** The update answered while its fold was closed in view. */
  answeredId: string | undefined,
  scroll: NativeChatToolRunScroll | null
): void {
  const isFollowingEnd = useEffectEvent(() => scroll?.isFollowingEnd() ?? false)
  const leaveEnd = useEffectEvent(() => scroll?.readerLeavesEnd())
  const land = useEffectEvent((row: HTMLElement) =>
    scroll?.scrollMessageToTop(row, 'start', -FOLDED_RAIL_TOP_CLEARANCE_PX)
  )
  useLayoutEffect(() => {
    const fold = foldRef.current
    const root = scrollRootOf(fold)
    if (answeredId === undefined || !fold || !root) {
      return
    }
    const rowOf = (): HTMLElement | null =>
      fold.querySelector(`[data-native-chat-bot-fold-member="${CSS.escape(answeredId)}"]`)
    const row = rowOf()
    if (!row) {
      return
    }
    /** Whether the answer shows whole, or from its top when it is taller than the view, `less` its last
     *  growth. A chat following its end is about to rest there, wherever it is now. */
    const shows = (less = 0): boolean => {
      const view = root.clientHeight
      const box = row.getBoundingClientRect()
      const place = box.top - root.getBoundingClientRect().top + root.scrollTop
      const rest = isFollowingEnd() ? Math.max(0, root.scrollHeight - less - view) : root.scrollTop
      const top = place - rest
      return top >= 0 && (top + box.height - less <= view || top <= FOLDED_RAIL_TOP_CLEARANCE_PX)
    }
    let stop = (): void => {}
    const takeReader = (): void => {
      if (isFollowingEnd()) {
        leaveEnd()
      }
      // The chat measures the opened fold in the frame after this one. Scrolled past it any sooner, its
      // growth would count as rows above the reader and carry them on down.
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          land(row)
          stop = settleFoldLanding(root, rowOf, land, () => {})
        })
      })
      stop = () => cancelAnimationFrame(frame)
    }
    // An answer that shows can still be drawing its text. Only its own growth takes the reader along: what
    // the chat adds under it later scrolls it away as it does any row.
    let height = row.getBoundingClientRect().height
    const growth = new ResizeObserver(() => {
      const grown = row.getBoundingClientRect().height - height
      height += grown
      if (grown > 0 && !shows() && shows(grown)) {
        growth.disconnect()
        takeReader()
      }
    })
    if (shows()) {
      growth.observe(row)
    } else {
      takeReader()
    }
    const letGo = (): void => {
      growth.disconnect()
      stop()
    }
    READER_MOVES.forEach((type) => root.addEventListener(type, letGo, { passive: true }))
    return () => {
      letGo()
      READER_MOVES.forEach((type) => root.removeEventListener(type, letGo))
    }
  }, [answeredId, foldRef])
}
