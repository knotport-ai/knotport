import type { TimelineDrumElements } from './timeline-drum-painter'
import type { TimelineItem } from './timeline-item'

/** The transcript a drum drives. */
export type TimelineTranscript = {
  scroller: () => HTMLElement | null
  /** Each item's row start in scroll coordinates; null when unknown. */
  rowStarts: (items: readonly TimelineItem[]) => readonly (number | null)[]
  /** Scrolls as the reader would, so following the end stops or resumes. */
  scrollBy: (delta: number) => void
  /** Settles a jump with the row's first line this far down the pane; loads history if it must. */
  land: (item: TimelineItem, rowTop: number) => void
  flash: (item: TimelineItem) => void
}

export type TimelineDrumHost = TimelineDrumElements & {
  preview: HTMLElement
  /** Shows this item in the preview card; called only when the item changes. */
  showPreview: (item: TimelineItem) => void
  /** The message being read changed: the slider's value. */
  onReading: (index: number, item: TimelineItem) => void
  reducedMotion: () => boolean
}
