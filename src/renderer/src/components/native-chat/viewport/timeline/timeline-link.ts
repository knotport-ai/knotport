// Joins a chat's drum with its search popover: they mount in different places over one transcript.
import { createContext, useContext, useMemo, useSyncExternalStore } from 'react'
import { useMessageStars } from './message-stars'
import { timelineHits, type TimelineFilter, type TimelineItem } from './timeline-item'

/** What the drum offers the popover while it is on screen. */
export type TimelineDrumHandle = {
  items: readonly TimelineItem[]
  /** The search button the popover hangs from. */
  cap: HTMLElement
  readingIndex: () => number
  jumpTo: (index: number) => void
  /** Rests the bar on the message Find just brought into view. */
  settleOn: (rowId: string | null) => void
}

export type TimelineSearch = { filter: TimelineFilter; query: string }

export type TimelineLinkState = {
  drum: TimelineDrumHandle | null
  search: TimelineSearch
  /** The popover's box, which the drum's preview card stays clear of. */
  popover: HTMLElement | null
}

const IDLE: TimelineLinkState = {
  drum: null,
  search: { filter: 'all', query: '' },
  popover: null
}

export class TimelineLink {
  private state = IDLE
  private readonly listeners = new Set<() => void>()

  readonly read = (): TimelineLinkState => this.state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  update(change: Partial<TimelineLinkState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) {
      listener()
    }
  }
}

export type TimelineLinkValue = {
  link: TimelineLink
  /** Names the chat its stars belong to. */
  chatKey: string | null
  searchOpen: boolean
  /** Absent where Find in chat does not run. */
  openSearch?: () => void
  closeSearch: () => void
}

export const TimelineLinkContext = createContext<TimelineLinkValue | null>(null)

const NO_LINK = new TimelineLink()

export function useTimelineLinkState(): TimelineLinkState {
  const link = useContext(TimelineLinkContext)?.link ?? NO_LINK
  return useSyncExternalStore(link.subscribe, link.read)
}

/** The indexes the open search keeps, or null when it asks for nothing. */
export function useTimelineHits(items: readonly TimelineItem[]): readonly number[] | null {
  const { search } = useTimelineLinkState()
  const stars = useMessageStars(useContext(TimelineLinkContext)?.chatKey ?? null)
  return useMemo(() => timelineHits(items, search, stars), [items, search, stars])
}
