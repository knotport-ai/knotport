import { useLayoutEffect, useState, type RefObject } from 'react'
import type { BotItemLinkRow } from '../../../../../shared/bots/bot-item-link-rows'
import {
  computeVisibleLinkChipLayout,
  DEFAULT_OVERFLOW_PILL_WIDTH_PX,
  measureNaturalChipWidth,
  readFlexGapPx,
  type LinkChipLayoutResult
} from './bot-item-link-chip-layout'

/** Measure how many chips fit on the single row before paint and on every container or chip resize. */
export function useLinkChipLayout(
  rowRef: RefObject<HTMLDivElement | null>,
  listRef: RefObject<HTMLUListElement | null>,
  moreProbeRef: RefObject<HTMLSpanElement | null>,
  rows: readonly BotItemLinkRow[],
  total: number
): LinkChipLayoutResult {
  // A new set of chips creates new elements to observe; a chip that updates its title keeps its element.
  const keys = rows.map((row) => row.key).join('\n')
  const [layout, setLayout] = useState<LinkChipLayoutResult>(() => ({
    shown: rows.length,
    overflowCount: Math.max(0, total - rows.length),
    truncateLast: false
  }))
  useLayoutEffect(() => {
    const row = rowRef.current
    const list = listRef.current
    if (!row || !list) {
      return
    }
    const measure = (): void => {
      const containerWidth = row.clientWidth || row.getBoundingClientRect().width
      const chips = Array.from(list.children).filter(
        (chip): chip is HTMLElement => chip instanceof HTMLElement
      )
      const chipWidths = chips.map(measureNaturalChipWidth)
      const probeWidth = moreProbeRef.current?.getBoundingClientRect().width ?? 0
      const overflowPillWidth = probeWidth > 0 ? probeWidth : DEFAULT_OVERFLOW_PILL_WIDTH_PX
      const gap = readFlexGapPx(list)
      const next = computeVisibleLinkChipLayout({
        containerWidth,
        chipWidths,
        totalCount: total,
        overflowPillWidth,
        gap
      })
      setLayout((prev) =>
        prev.shown === next.shown &&
        prev.overflowCount === next.overflowCount &&
        prev.truncateLast === next.truncateLast
          ? prev
          : next
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    if (moreProbeRef.current) {
      observer.observe(moreProbeRef.current)
    }
    for (const chip of Array.from(list.children)) {
      observer.observe(chip)
    }
    return () => observer.disconnect()
  }, [rowRef, listRef, moreProbeRef, keys, total])
  return layout
}
