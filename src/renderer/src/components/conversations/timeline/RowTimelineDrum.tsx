import { useMemo, type ReactNode } from 'react'
import type { ConversationTranscriptWindow } from '@/lib/list-interaction/chat-transcript-window'
import { TimelineDrum } from '../../native-chat/viewport/timeline/TimelineDrum'
import type { TimelineTranscript } from '../../native-chat/viewport/timeline/timeline-drum-host'
import type { TimelineItem } from '../../native-chat/viewport/timeline/timeline-item'
import { flashTimelineRow } from '../../native-chat/viewport/timeline/timeline-row-flash'

/** Every attribute a room or 1:1 chat names its rows by. */
const ROW_ATTRIBUTES = [
  'data-timeline-anchor',
  'data-native-chat-message-id',
  'data-group-turn',
  'data-group-remote-ask',
  'data-inline-delegation'
]
const ROW_SELECTOR = ROW_ATTRIBUTES.map((name) => `[${name}]`).join(',')

/** The first drawn element of every row, by the id it carries. */
function drawnRows(scroller: HTMLElement): Map<string, HTMLElement> {
  const rows = new Map<string, HTMLElement>()
  for (const element of scroller.querySelectorAll<HTMLElement>(ROW_SELECTOR)) {
    for (const name of ROW_ATTRIBUTES) {
      const id = element.getAttribute(name)
      if (id && !rows.has(id)) {
        rows.set(id, element)
      }
    }
  }
  return rows
}

export type RowTimelineScroll = {
  /** Told before every move, as a wheel over the transcript would be, so following the end can stop. */
  beforeScroll: (delta: number) => void
  /** Back at the newest message, for a transcript that does not notice by itself. */
  reachEnd?: () => void
}

/** Lets a drum drive a transcript whose rows are found by id: 1:1 chats and both kinds of group. */
export function rowTimelineTranscript({
  scrollRef,
  readRowStarts,
  slotIndexOf,
  scroll
}: {
  scrollRef: React.RefObject<HTMLElement | null>
  readRowStarts?: ConversationTranscriptWindow['readRowStarts']
  /** A row's index in the virtual list. */
  slotIndexOf?: (item: TimelineItem) => number | undefined
  scroll: RowTimelineScroll
}): TimelineTranscript {
  const rowOf = (item: TimelineItem): HTMLElement | null =>
    (scrollRef.current && drawnRows(scrollRef.current).get(item.rowId)) ?? null
  const scrollBy = (delta: number): void => {
    const scroller = scrollRef.current
    if (scroller) {
      scroll.beforeScroll(delta)
      scroller.scrollTop += delta
      if (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 1) {
        scroll.reachEnd?.()
      }
    }
  }
  return {
    scroller: () => scrollRef.current,
    rowStarts: (items) => {
      const scroller = scrollRef.current
      if (!scroller) {
        return items.map(() => null)
      }
      const rows = drawnRows(scroller)
      const origin = scroller.getBoundingClientRect().top - scroller.scrollTop
      const startOf = readRowStarts?.() ?? null
      return items.map((item) => {
        const row = rows.get(item.rowId)
        if (row && row.getClientRects().length > 0) {
          return row.getBoundingClientRect().top - origin
        }
        const slot = startOf && slotIndexOf ? slotIndexOf(item) : undefined
        return slot === undefined ? null : (startOf?.(slot) ?? null)
      })
    },
    scrollBy,
    // Rows that mounted on the way in have their real heights now: close what is left of the gap.
    land: (item, rowTop) => {
      const scroller = scrollRef.current
      const row = rowOf(item)
      if (scroller && row) {
        const top = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top
        if (Math.abs(top - rowTop) > 1) {
          scrollBy(top - rowTop)
        }
      }
    },
    flash: (item) => flashTimelineRow(rowOf(item))
  }
}

export function RowTimelineDrum({
  items,
  avatars,
  scrollRef,
  readRowStarts,
  slotIndexOf,
  beforeScroll,
  reachEnd
}: {
  items: readonly TimelineItem[]
  avatars: ReadonlyMap<string, ReactNode>
} & Omit<Parameters<typeof rowTimelineTranscript>[0], 'scroll'> &
  RowTimelineScroll): React.JSX.Element | null {
  const transcript = useMemo(
    () =>
      rowTimelineTranscript({
        scrollRef,
        readRowStarts,
        slotIndexOf,
        scroll: { beforeScroll, reachEnd }
      }),
    [beforeScroll, reachEnd, readRowStarts, scrollRef, slotIndexOf]
  )
  return <TimelineDrum items={items} transcript={transcript} avatars={avatars} />
}
