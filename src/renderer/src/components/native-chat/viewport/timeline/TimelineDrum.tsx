import './timeline-drum.css'
import { Search } from 'lucide-react'
import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref
} from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { useMessageStars } from './message-stars'
import { TimelineDrumController } from './timeline-drum-controller'
import {
  DRUM_BAR_HEIGHT_PX,
  DRUM_BAR_WIDTH_PX,
  DRUM_CAP_GAP_PX,
  DRUM_COUNT_GAP_PX,
  DRUM_POOL_SIZE,
  DRUM_TICK_HEIGHT_PX,
  DRUM_TICK_WIDTH_PX,
  drumRadiusFor
} from './timeline-drum-geometry'
import type { TimelineTranscript } from './timeline-drum-host'
import { TimelineDrumWake } from './timeline-drum-wake'
import { timelineSearchAsks, type TimelineItem, type TimelineScope } from './timeline-item'
import { TimelineLinkContext, useTimelineHits, useTimelineLinkState } from './timeline-link'
import {
  timelineDrumHandlers,
  timelineDrumWakeHandlers,
  useTimelineDrumWheel,
  useTimelineTranscriptEvents
} from './use-timeline-drum-input'
import { TimelinePreviewCard, type TimelinePreviewCardHandle } from './TimelinePreviewCard'

/** The drum's axis, in from the pane's right edge. */
const AXIS_PX = 30
/** The pointer's band around the axis; it stops short of the transcript's scrollbar. Anywhere on
 *  it, from the search button down to the total, wakes the resting drum. */
const ZONE_RIGHT_PX = 12
const ZONE_WIDTH_PX = 40
const CAP_PX = 28
const COUNT_HEIGHT_PX = 16
/** Fewer messages than this need no map, and fewer requests no ticks. */
export const TIMELINE_MIN_ITEMS = 3

const POOL = Array.from({ length: DRUM_POOL_SIZE }, (_, slot) => slot)
const keepFocus = (event: React.MouseEvent): void => event.preventDefault()

export type TimelineDrumRef = {
  /** The transcript landed on this message by its own means. */
  landed: (id: string) => void
}

export type TimelineDrumProps = {
  ref?: Ref<TimelineDrumRef>
  /** Every message the chat draws; the drum picks what gets a tick. */
  items: readonly TimelineItem[]
  transcript: TimelineTranscript
  avatars: ReadonlyMap<string, ReactNode>
  /** A message whose history is loading before the chat can go to it. */
  pendingId?: string | null
}

/** The chat's timeline: one tick for each thing people asked on a rolling drum, the same in every kind
 *  of chat. A search brings in every other message, so it can go to any of them, until it is cleared. */
export function TimelineDrum({ items, ...rest }: TimelineDrumProps): React.JSX.Element | null {
  const { search } = useTimelineLinkState()
  const requests = useMemo(() => items.filter((item) => item.humanRequest === true), [items])
  if (items.length < TIMELINE_MIN_ITEMS) {
    return null
  }
  const searching = timelineSearchAsks(search)
  // Its search button stays without them: stars, files and decisions are on replies too.
  const ticksHidden = !searching && requests.length < TIMELINE_MIN_ITEMS
  const all = searching || ticksHidden
  return (
    <Drum
      {...rest}
      items={all ? items : requests}
      scope={all ? 'all' : 'requests'}
      ticksHidden={ticksHidden}
    />
  )
}

function Drum({
  ref,
  items,
  scope,
  ticksHidden,
  transcript,
  avatars,
  pendingId = null
}: TimelineDrumProps & {
  scope: TimelineScope
  /** Leaves only the search button. */
  ticksHidden: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const link = useContext(TimelineLinkContext)
  const shortcut = useOptionalShortcutLabel('chat.find')
  const { search, popover } = useTimelineLinkState()
  const hits = useTimelineHits(items)
  const stars = useMessageStars(link?.chatKey ?? null)

  const rootRef = useRef<HTMLDivElement>(null)
  const sliderRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLSpanElement>(null)
  const ticksRef = useRef<HTMLDivElement>(null)
  const positionRef = useRef<HTMLSpanElement>(null)
  const totalRef = useRef<HTMLSpanElement>(null)
  const capRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<TimelinePreviewCardHandle>(null)
  const controllerRef = useRef<TimelineDrumController | null>(null)
  const wakeRef = useRef<TimelineDrumWake | null>(null)
  const [radius, setRadius] = useState<number | null>(() => drumRadiusFor(Number.MAX_SAFE_INTEGER))

  const readTranscript = useRef(transcript)
  const itemsRef = useRef(items)
  const previewAbout = useRef({ query: '', stars })
  useLayoutEffect(() => {
    readTranscript.current = transcript
    itemsRef.current = items
    previewAbout.current = { query: link?.searchOpen ? search.query : '', stars }
  })

  const announce = useEffectEvent((index: number, item: TimelineItem) => {
    const slider = sliderRef.current
    if (!slider) {
      return
    }
    const count = itemsRef.current.length
    slider.setAttribute('aria-valuemax', String(count))
    slider.setAttribute('aria-valuenow', String(index + 1))
    slider.setAttribute(
      'aria-valuetext',
      t(
        'components.native-chat.timeline.value',
        'Message {{index}} of {{count}}, {{sender}}: {{text}}',
        {
          index: index + 1,
          count,
          sender: item.senderName,
          text: item.text
        }
      )
    )
  })

  useLayoutEffect(() => {
    const [root, card] = [rootRef.current, cardRef.current?.element()]
    const [bar, ticks] = [barRef.current, ticksRef.current]
    const [position, total] = [positionRef.current, totalRef.current]
    if (!root || !card || !bar || !ticks || !position || !total) {
      return
    }
    const controller = new TimelineDrumController(
      {
        ticks: Array.from(ticks.children).filter((node) => node instanceof HTMLElement),
        bar,
        position,
        total,
        preview: card,
        showPreview: (item) => {
          const { query, stars: starred } = previewAbout.current
          cardRef.current?.show(item, { query, starred: starred.has(item.rowId) })
        },
        onReading: announce,
        reducedMotion: readPrefersReducedMotion
      },
      () => readTranscript.current
    )
    controllerRef.current = controller
    const wake = new TimelineDrumWake((awake) => {
      root.toggleAttribute('data-awake', awake)
      controller.wakeTo(awake ? 1 : 0)
    })
    wakeRef.current = wake
    return () => {
      wake.dispose()
      wakeRef.current = null
      controller.dispose()
      controllerRef.current = null
    }
  }, [])

  // Find in chat, by its button or the shortcut, opens on a drum that is awake.
  const searchOpen = link?.searchOpen ?? false
  useLayoutEffect(() => {
    wakeRef.current?.hold('search', searchOpen)
  }, [searchOpen])

  // Before the items: their first frame already needs the pane's size.
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) {
      return
    }
    const measure = (): void => {
      const height = root.clientHeight
      const next = drumRadiusFor(height)
      setRadius(next)
      if (next !== null) {
        controllerRef.current?.setLayout(height / 2, next)
        controllerRef.current?.syncFromScroll()
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    controllerRef.current?.setItems(items, scope)
  }, [items, scope])
  useLayoutEffect(() => {
    controllerRef.current?.setHits(hits)
  }, [hits])
  useLayoutEffect(() => {
    if (ticksHidden) {
      controllerRef.current?.letGo()
    }
  }, [ticksHidden])
  useEffect(() => {
    if (pendingId === null) {
      controllerRef.current?.pagingEnded()
    }
  }, [pendingId])
  useImperativeHandle(ref, () => ({ landed: (id) => controllerRef.current?.landed(id) }), [])

  useTimelineTranscriptEvents(controllerRef, readTranscript)
  useTimelineDrumWheel(rootRef, controllerRef, readTranscript)

  const settleOn = useCallback((rowId: string | null) => {
    const item = rowId === null ? null : itemsRef.current.find((entry) => entry.rowId === rowId)
    if (item) {
      controllerRef.current?.landed(item.id)
    }
  }, [])
  const shown = radius !== null
  const timelineLink = link?.link
  useLayoutEffect(() => {
    const cap = capRef.current
    if (!timelineLink || !cap || !shown) {
      return
    }
    timelineLink.update({
      drum: {
        items,
        cap,
        readingIndex: () => controllerRef.current?.readingIndex ?? 0,
        jumpTo: (index) => controllerRef.current?.jumpTo(index),
        settleOn
      }
    })
    return () => timelineLink.update({ drum: null })
  }, [items, settleOn, shown, timelineLink])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!popover || !root) {
      controllerRef.current?.preview.setFloor(null)
      return
    }
    const measure = (): void =>
      controllerRef.current?.preview.setFloor(
        popover.getBoundingClientRect().bottom - root.getBoundingClientRect().top
      )
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(popover)
    return () => observer.disconnect()
  }, [popover])

  const drawn = radius ?? 0
  const searchLabel = t('components.native-chat.timeline.search', 'Search and filter')
  const centered = 'absolute left-1/2 -translate-x-1/2'
  const railAbove = drawn + DRUM_CAP_GAP_PX + CAP_PX / 2
  const railBelow = drawn + DRUM_COUNT_GAP_PX + COUNT_HEIGHT_PX / 2
  return (
    // Rests as a quiet strip of ticks; `data-awake` marks the full drum.
    <div
      ref={rootRef}
      data-timeline-drum=""
      data-pane-side="end"
      data-native-chat-typing-redirect-ignore="true"
      {...timelineDrumWakeHandlers(wakeRef)}
      className={cn('pointer-events-none absolute inset-0 z-10', !shown && 'invisible')}
    >
      <div
        hidden={ticksHidden}
        className="absolute top-1/2 h-0 w-0"
        style={{ right: AXIS_PX }}
        data-pending={pendingId === null ? undefined : ''}
      >
        <div ref={ticksRef} aria-hidden>
          {POOL.map((slot) => (
            <span
              key={slot}
              data-timeline-tick=""
              className="absolute rounded-full"
              style={{
                width: DRUM_TICK_WIDTH_PX,
                height: DRUM_TICK_HEIGHT_PX,
                left: -DRUM_TICK_WIDTH_PX / 2,
                top: -DRUM_TICK_HEIGHT_PX / 2
              }}
            />
          ))}
        </div>
        {/* The pulse has its own node: the bar's opacity is the painter's. */}
        <span
          className={cn(
            'absolute',
            pendingId !== null && 'animate-pulse motion-reduce:animate-none'
          )}
        >
          <span
            ref={barRef}
            aria-hidden
            data-timeline-bar=""
            className="absolute rounded-full"
            style={{
              width: DRUM_BAR_WIDTH_PX,
              height: DRUM_BAR_HEIGHT_PX,
              left: -DRUM_BAR_WIDTH_PX / 2,
              top: -DRUM_BAR_HEIGHT_PX / 2
            }}
          />
        </span>
        <span
          ref={positionRef}
          aria-hidden
          data-timeline-position=""
          className={cn(
            centered,
            'text-xs leading-4 font-medium tabular-nums text-muted-foreground'
          )}
          style={{ top: -(drawn + DRUM_COUNT_GAP_PX) - COUNT_HEIGHT_PX / 2 }}
        />
        <span
          ref={totalRef}
          aria-hidden
          data-timeline-total=""
          className={cn(
            centered,
            'text-xs leading-4 font-medium tabular-nums text-muted-foreground'
          )}
          style={{ top: drawn + DRUM_COUNT_GAP_PX - COUNT_HEIGHT_PX / 2 }}
        />
      </div>
      <div
        aria-hidden
        data-timeline-rail=""
        className="pointer-events-auto absolute"
        style={{
          right: ZONE_RIGHT_PX,
          width: ZONE_WIDTH_PX,
          top: `calc(50% - ${railAbove}px)`,
          height: railAbove + railBelow
        }}
      />
      <div
        ref={sliderRef}
        hidden={ticksHidden}
        role="slider"
        tabIndex={0}
        aria-label={t('components.native-chat.timeline.label', 'Chat timeline')}
        aria-orientation="vertical"
        aria-valuemin={1}
        // Kept current by the controller as the reader moves; React writes only this first value.
        aria-valuemax={1}
        aria-valuenow={1}
        onMouseDown={keepFocus}
        {...timelineDrumHandlers(controllerRef, AXIS_PX - ZONE_RIGHT_PX)}
        className="pointer-events-auto absolute top-1/2 -translate-y-1/2 cursor-default touch-none rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        style={{ right: ZONE_RIGHT_PX, width: ZONE_WIDTH_PX, height: drawn * 2 }}
      />
      <TimelinePreviewCard ref={cardRef} avatars={avatars} />
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            ref={capRef}
            type="button"
            hidden={!link?.openSearch}
            data-timeline-search=""
            aria-label={searchLabel}
            aria-expanded={link?.searchOpen ?? false}
            onMouseDown={keepFocus}
            onClick={() => (link?.searchOpen ? link.closeSearch() : link?.openSearch?.())}
            className="pointer-events-auto absolute flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-expanded:bg-primary aria-expanded:text-primary-foreground"
            style={{
              right: AXIS_PX - CAP_PX / 2,
              top: `calc(50% - ${drawn + DRUM_CAP_GAP_PX + CAP_PX / 2}px)`
            }}
          >
            <Search className="size-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="left" sideOffset={6}>
          {shortcut ? `${searchLabel} ${shortcut}` : searchLabel}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}
