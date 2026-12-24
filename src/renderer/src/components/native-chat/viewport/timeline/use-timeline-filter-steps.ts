import { useCallback, useState } from 'react'
import { timelineHitStep } from './timeline-item'
import { useTimelineHits, useTimelineLinkState } from './timeline-link'

const NO_ITEMS: readonly never[] = []

/** Steps message by message through what a filter keeps, moving the drum and the chat together. */
export function useTimelineFilterSteps(): {
  matchCount: number
  activeIndex: number
  step: (direction: 1 | -1) => void
} {
  const { drum, search } = useTimelineLinkState()
  const hits = useTimelineHits(drum?.items ?? NO_ITEMS) ?? NO_ITEMS
  const [stepped, setStepped] = useState<{ search: typeof search; id: string } | null>(null)
  const current =
    stepped?.search === search
      ? (hits.find((index) => drum?.items[index]?.id === stepped.id) ?? null)
      : null
  const step = useCallback(
    (direction: 1 | -1) => {
      const next =
        drum && timelineHitStep(hits, { current, reading: drum.readingIndex() }, direction)
      const item = next === null ? undefined : drum?.items[next]
      if (drum && item && next !== null) {
        setStepped({ search, id: item.id })
        drum.jumpTo(next)
      }
    },
    [current, drum, hits, search]
  )
  return {
    matchCount: hits.length,
    activeIndex: current === null ? -1 : hits.indexOf(current),
    step
  }
}
