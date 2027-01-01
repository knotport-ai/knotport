import { createContext, useCallback, useMemo, type RefObject } from 'react'

export type NativeChatToolRunScroll = {
  /** Whether a run may keep the view still itself: not while the transcript does so for its whole row. */
  canAdjustToolRunScroll: (run: Element | null) => boolean
  adjustToolRunScroll: (delta: number) => void
  isFollowingEnd: () => boolean
  readerLeavesEnd: () => void
  /** Leaves the end for `element`, landing `inset` pixels into it, and holds it there. */
  scrollMessageToTop: (element: HTMLElement, edge?: 'start', inset?: number) => void
}

export const NativeChatTranscriptScrollContext = createContext<NativeChatToolRunScroll | null>(null)

export function useNativeChatToolRunScroll(
  scrollRef: RefObject<HTMLDivElement | null>,
  isVisible: boolean,
  {
    isAlignPending,
    isRowAboveReader,
    markProgrammaticScroll
  }: {
    isAlignPending?: () => boolean
    isRowAboveReader?: (element: Element) => boolean
    markProgrammaticScroll: (offset: number) => void
  },
  {
    isFollowingEnd,
    readerLeavesEnd,
    scrollMessageToTop
  }: Pick<NativeChatToolRunScroll, 'isFollowingEnd' | 'readerLeavesEnd' | 'scrollMessageToTop'>
): NativeChatToolRunScroll {
  const canAdjustToolRunScroll = useCallback(
    (run: Element | null) =>
      isVisible && !isFollowingEnd() && !isAlignPending?.() && !(run && isRowAboveReader?.(run)),
    [isAlignPending, isFollowingEnd, isRowAboveReader, isVisible]
  )
  const adjustToolRunScroll = useCallback(
    (delta: number) => {
      const element = scrollRef.current
      if (element && canAdjustToolRunScroll(null)) {
        const previous = element.scrollTop
        element.scrollTop += delta
        if (element.scrollTop !== previous) {
          markProgrammaticScroll(element.scrollTop)
        }
      }
    },
    [canAdjustToolRunScroll, markProgrammaticScroll, scrollRef]
  )
  return useMemo(
    () => ({
      canAdjustToolRunScroll,
      adjustToolRunScroll,
      isFollowingEnd,
      readerLeavesEnd,
      scrollMessageToTop
    }),
    [
      adjustToolRunScroll,
      canAdjustToolRunScroll,
      isFollowingEnd,
      readerLeavesEnd,
      scrollMessageToTop
    ]
  )
}
