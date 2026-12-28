import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import './native-chat-find.css'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ImeInput } from '@/lib/text-input/ime/ime-text-field'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatFind } from './use-native-chat-find'
import { useNativeChatHostFind } from './use-native-chat-host-find'
import { NativeChatHostFindContext } from './native-chat-host-find'
import { nativeChatFindQuery } from './native-chat-find-query'
import {
  ConversationModelFindContext,
  useConversationModelFind
} from '@/lib/list-interaction/chat-transcript-window'
import { cn } from '@/lib/class-names'
import { FLOATING_GLASS_SURFACE } from '@/components/ui/floating-glass'
import { TimelineFilterChips } from '../timeline/TimelineFilterChips'
import { TimelineLinkContext, useTimelineLinkState } from '../timeline/timeline-link'
import type { TimelineFilter } from '../timeline/timeline-item'
import { useTimelineFilterSteps } from '../timeline/use-timeline-filter-steps'
import { useTimelinePopoverPlace } from '../timeline/use-timeline-popover-place'

const STEP_KEYS: Readonly<Record<string, 1 | -1>> = { ArrowUp: -1, ArrowDown: 1 }

/** Find in chat and the timeline's filters, in one popover hung from the drum's search button. */

export function NativeChatFindBar({
  find,
  isVisible
}: {
  find: NativeChatFind
  isVisible: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { query, setQuery, close, rootRef, barRef, inputRef, takeOpenFocus } = find
  const searchQuery = nativeChatFindQuery(query)
  const host = useContext(NativeChatHostFindContext)
  const model = useContext(ConversationModelFindContext)
  const timeline = useContext(TimelineLinkContext)?.link
  const { drum, search } = useTimelineLinkState()
  const place = useTimelinePopoverPlace(barRef, drum?.cap ?? null)
  const { filter } = search
  // A filter steps through whole messages; words alone are found one by one in the transcript.
  const filtering = filter !== 'all' && drum !== null
  const words = filtering ? '' : searchQuery
  const settleOn = drum?.settleOn
  const { revealMatch: revealInTranscript } = find
  const revealMatch = useCallback(
    (match: Range) => {
      revealInTranscript(match)
      const { startContainer: start } = match
      const row = (start instanceof Element ? start : start.parentElement)?.closest(
        '[data-native-chat-message-id]'
      )
      settleOn?.(row?.getAttribute('data-native-chat-message-id') ?? null)
    },
    [revealInTranscript, settleOn]
  )
  // Local Find keeps the reader in place when opened with a retained query.
  const [initialQuery] = useState(() => (host && find.isOpenedHere?.() ? null : searchQuery))
  const hostFind = useNativeChatHostFind({
    host,
    revealRow: find.revealRow,
    rootRef,
    barRef,
    query: words,
    isVisible: isVisible && model === null,
    revealMatch,
    restoredQuery: initialQuery
  })
  const modelFind = useConversationModelFind({
    model,
    rootRef,
    query: words,
    isVisible: isVisible && model !== null
  })
  const filterSteps = useTimelineFilterSteps()
  const { matchCount, activeIndex, step } = filtering ? filterSteps : model ? modelFind : hostFind
  const incomplete = !filtering && model === null && hostFind.incomplete

  useLayoutEffect(() => {
    timeline?.update({ search: { filter: timeline.read().search.filter, query: searchQuery } })
  }, [searchQuery, timeline])
  useLayoutEffect(() => {
    timeline?.update({ popover: barRef.current })
    return () => timeline?.update({ popover: null, search: { filter: 'all', query: '' } })
  }, [barRef, timeline])
  const modelMatchId = model ? modelFind.activeMessageId : null
  useEffect(() => {
    settleOn?.(modelMatchId)
  }, [activeIndex, modelMatchId, settleOn])

  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) {
      return
    }
    opened.current = true
    if (!takeOpenFocus()) {
      return
    }
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [inputRef, takeOpenFocus])

  // Dismiss when pressing outside the popover and this pane's linked timeline drum; keep hidden tabs' retained find open.
  const dismissOnOutsidePress = useEffectEvent(() => {
    close({ restoreFocus: false })
  })
  useEffect(() => {
    if (!isVisible) {
      return
    }
    const ownerDocument = barRef.current?.ownerDocument ?? document
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      const bar = barRef.current
      if (!(target instanceof Node) || !bar || bar.contains(target)) {
        return
      }
      const cap = timeline?.read().drum?.cap ?? null
      const drumRoot = cap?.closest('[data-timeline-drum]') ?? cap
      if (drumRoot?.contains(target)) {
        return
      }
      dismissOnOutsidePress()
    }
    ownerDocument.addEventListener('pointerdown', onPointerDown, true)
    return () => ownerDocument.removeEventListener('pointerdown', onPointerDown, true)
  }, [barRef, isVisible, timeline])

  const status = incomplete
    ? t('components.native-chat.find.incomplete', 'Chat search incomplete')
    : !searchQuery && !filtering
      ? t('components.native-chat.timeline.searchHint', 'Type to search, or pick a filter')
      : matchCount === 0
        ? t('components.native-chat.find.noResults', 'No results')
        : activeIndex < 0
          ? t('components.native-chat.timeline.matches', '{{count}} found', { count: matchCount })
          : t('components.native-chat.timeline.matchPosition', '{{position}} of {{total}}', {
              position: activeIndex + 1,
              total: matchCount
            })
  const previousLabel = t('components.native-chat.find.previousMatch', 'Previous match')
  const nextLabel = t('components.native-chat.find.nextMatch', 'Next match')
  const closeLabel = t('components.native-chat.find.close', 'Close')
  const pickFilter = (next: TimelineFilter): void =>
    timeline?.update({ search: { filter: next, query: searchQuery } })

  return (
    <div
      ref={barRef}
      role="search"
      // The chat sends clicks on its plain surface to the composer; the bar's are its own.
      data-native-chat-typing-redirect-ignore="true"
      data-native-chat-find-bar="true"
      data-pane-side="end"
      style={place ?? undefined}
      className={cn(
        'absolute z-20 w-80 max-w-[calc(100%-2rem)] animate-in rounded-2xl p-2 pb-1 text-popover-foreground duration-150 fade-in-0 motion-safe:slide-in-from-right-2',
        place === null &&
          'top-[calc(var(--native-chat-find-top-inset,0px)+var(--spacing)*2)] right-4',
        FLOATING_GLASS_SURFACE
      )}
      onMouseDown={(event) => {
        // A press on a button, the count or padding keeps typing in the find input.
        if (event.target !== inputRef.current) {
          event.preventDefault()
          inputRef.current?.focus()
        }
      }}
      onKeyDown={(event) => {
        // Buttons keep their own keys (Previous, Close); only the input steps.
        if (event.target !== inputRef.current || event.nativeEvent.isComposing) {
          return
        }
        // Return goes back through the chat, as a reader looking for something older does.
        const direction = event.key === 'Enter' ? (event.shiftKey ? 1 : -1) : STEP_KEYS[event.key]
        if (direction !== undefined) {
          event.preventDefault()
          step(direction)
        }
      }}
    >
      <div className="flex h-9 items-center gap-2 rounded-xl bg-foreground/6 ps-2.5 pe-1.5">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <ImeInput
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('components.native-chat.timeline.searchPlaceholder', 'Search this chat')}
          aria-label={t('components.native-chat.find.label', 'Find in chat')}
          className="min-w-0 flex-1 border-none bg-transparent text-sm text-popover-foreground outline-none placeholder:text-muted-foreground"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => close()}
          className="shrink-0"
          title={closeLabel}
          aria-label={closeLabel}
        >
          <X size={14} />
        </Button>
      </div>
      {drum ? <TimelineFilterChips filter={filter} onFilter={pickFilter} /> : null}
      <div className="flex h-8.5 items-center gap-1 ps-1.5 pe-0.5">
        <span
          aria-live="polite"
          className="min-w-0 flex-1 truncate text-xs tabular-nums text-muted-foreground"
        >
          {status}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => step(-1)}
          disabled={matchCount === 0}
          className="shrink-0"
          title={previousLabel}
          aria-label={previousLabel}
        >
          <ChevronUp size={14} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => step(1)}
          disabled={matchCount === 0}
          className="shrink-0"
          title={nextLabel}
          aria-label={nextLabel}
        >
          <ChevronDown size={14} />
        </Button>
      </div>
    </div>
  )
}
