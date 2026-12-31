import { useMemo } from 'react'
import type { NativeChatJumpItem } from '../navigation/use-native-chat-history-jump'
import { nativeChatTranscriptSlotRow } from '../navigation/use-native-chat-rail-jump-landing'
import type { NativeChatTranscriptWindow } from '../virtualization/native-chat-transcript-window-types'
import { TimelineDrum } from './TimelineDrum'
import type { TimelineTranscript } from './timeline-drum-host'
import { flashTimelineRow } from './timeline-row-flash'
import type { NativeChatTimeline } from './use-native-chat-timeline'

/** An agent or bot chat's drum, which moves its virtual transcript through the chat's navigation. */
export function NativeChatTimelineDrum({
  timeline,
  scrollRef,
  readRowStart,
  onReaderScroll,
  navigation: { selectRailItem, pendingRailId }
}: {
  timeline: NativeChatTimeline
  scrollRef: React.RefObject<HTMLDivElement | null>
  readRowStart: NativeChatTranscriptWindow['readRowStart']
  /** Told before every move, as a wheel over the transcript would be. */
  onReaderScroll: (delta: number) => void
  navigation: {
    selectRailItem: (picked: NativeChatJumpItem, offset?: number) => void
    /** A message whose older history is still paging in. */
    pendingRailId: string | null
  }
}): React.JSX.Element | null {
  const transcript = useMemo(
    (): TimelineTranscript => ({
      scroller: () => scrollRef.current,
      rowStarts: (items) =>
        items.map(({ slotIndex }) => (slotIndex === null ? null : readRowStart(slotIndex))),
      scrollBy: (delta) => {
        const scroller = scrollRef.current
        if (scroller) {
          onReaderScroll(delta)
          scroller.scrollTop += delta
        }
      },
      // An offset counts pixels into the row; the row rests below the pane's top.
      // Without one the jump opens the updates it sits in, and lands on it there.
      land: ({ rowId, slotIndex, inUpdates }, rowTop) =>
        selectRailItem({ id: rowId, slotIndex }, inUpdates ? undefined : -rowTop),
      flash: ({ slotIndex }) => {
        if (slotIndex !== null) {
          flashTimelineRow(nativeChatTranscriptSlotRow(scrollRef.current, slotIndex))
        }
      }
    }),
    [onReaderScroll, readRowStart, scrollRef, selectRailItem]
  )
  return timeline.fits ? (
    <TimelineDrum
      ref={timeline.drumRef}
      items={timeline.items}
      transcript={transcript}
      avatars={timeline.avatars}
      pendingId={pendingRailId}
    />
  ) : null
}
