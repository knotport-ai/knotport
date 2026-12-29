// A new search scrolls once, to its first match. Updates folded in the chat open a moment after the
// search starts, so that scroll waits for them and holds the match in view until the rows sit still.

import { useEffect, useEffectEvent, useState } from 'react'
import { nativeChatFindGeometry } from './native-chat-find-visibility'

/** Frames in a row the match must hold its place before opened rows count as laid out. */
const STILL_FRAMES = 3
/** A chat that never holds still (a reply streaming in) is left alone after this many. */
const MAX_FRAMES = 30

type Layout = {
  scroller: Element | null
  bar: () => DOMRectReadOnly | null
  /** The match the search is on now. */
  match: () => Range | undefined
  reveal: (match: Range) => void
}

export type NativeChatFindFirstReveal = {
  /** Whether this search is still to choose the query's first match and bring it into view. */
  owed: (search: { newQuery: boolean; folded: boolean }) => boolean
  /** A search ran with the updates open: `picked` when it had a match to choose. */
  searched: (picked: boolean, layout: Layout) => void
  /** The query has had its scroll, or a step took its place. */
  drop: () => void
  /** The reader took over: nothing moves the transcript for this query again. */
  yieldToReader: () => void
  /** Whether the reader has moved on since the query was new. */
  readerMoved: () => boolean
}

function createFirstReveal(): NativeChatFindFirstReveal {
  let owes = false
  let moved = false
  // From the moment updates are seen folded until the rows they open into sit still.
  let opening = false
  let layout: Layout | null = null
  let frame: number | null = null
  let last = Number.NaN
  let still = 0
  let frames = 0
  const restart = (): void => {
    last = Number.NaN
    still = 0
    frames = 0
  }
  const drop = (): void => {
    owes = false
    opening = false
    layout = null
    if (frame !== null) {
      cancelAnimationFrame(frame)
      frame = null
    }
  }
  const look = (): void => {
    frame = null
    if (!layout) {
      return
    }
    const { scroller, bar, match: current, reveal } = layout
    const match = current()
    const drawn = match && !match.collapsed && match.startContainer.isConnected
    const at = drawn ? match.getBoundingClientRect().top : (scroller?.scrollHeight ?? 0)
    still = at === last ? still + 1 : 0
    last = at
    frames += 1
    if (still === STILL_FRAMES || frames === MAX_FRAMES) {
      drop()
      return
    }
    if (drawn && scroller && !nativeChatFindGeometry(scroller).inView(match, bar())) {
      reveal(match)
    }
    frame = requestAnimationFrame(look)
  }
  return {
    owed: ({ newQuery, folded }) => {
      if (newQuery) {
        owes = true
        moved = false
        opening ||= folded
        restart()
      }
      return owes
    },
    searched: (picked, drawn) => {
      owes = owes && opening && !picked
      if (opening) {
        layout = drawn
        frame ??= requestAnimationFrame(look)
      }
    },
    drop,
    yieldToReader: () => {
      moved = true
      drop()
    },
    readerMoved: () => moved
  }
}

export function useNativeChatFindFirstReveal(
  rootRef: React.RefObject<HTMLElement | null>,
  barRef: React.RefObject<HTMLElement | null>,
  isVisible: boolean,
  /** The reader took over, for whatever else was still bringing the first match in. */
  onReaderMoved?: () => void
): NativeChatFindFirstReveal {
  const [firstReveal] = useState(createFirstReveal)
  const yieldToReader = useEffectEvent(() => {
    firstReveal.yieldToReader()
    onReaderMoved?.()
  })
  useEffect(() => {
    const root = rootRef.current
    if (!isVisible || !root) {
      return
    }
    const onReaderInput = (event: Event): void => {
      if (!(event.target instanceof Node && barRef.current?.contains(event.target))) {
        yieldToReader()
      }
    }
    // What moves the transcript under a reader's hand.
    root.addEventListener('wheel', onReaderInput, { capture: true, passive: true })
    root.addEventListener('touchmove', onReaderInput, { capture: true, passive: true })
    root.addEventListener('pointerdown', onReaderInput, true)
    root.addEventListener('keydown', onReaderInput, true)
    return () => {
      firstReveal.drop()
      root.removeEventListener('wheel', onReaderInput, true)
      root.removeEventListener('touchmove', onReaderInput, true)
      root.removeEventListener('pointerdown', onReaderInput, true)
      root.removeEventListener('keydown', onReaderInput, true)
    }
  }, [barRef, firstReveal, isVisible, rootRef])
  return firstReveal
}
