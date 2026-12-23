import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { MENU_SURFACE_CLASS } from '@/components/ui/menu-surface'
import { cn } from '@/lib/class-names'
import { useWindowedCommandVirtualizer } from '@/lib/list-interaction/use-windowed-command-virtualizer'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useNowSnapshot } from '@/lib/window-activity/use-now'
import {
  getNativeChatMessageDay,
  getNativeChatMessageTimeFormatter
} from '../../../../../shared/native-chat/transcript/messages/native-chat-message-time'
import { nativeChatRailRowDisplay } from '../../native-chat/viewport/rail/native-chat-rail-filter'
import type { NativeChatRailListMode } from '../../native-chat/viewport/rail/use-native-chat-rail-list-open'
import type { GroupMessageRailItem } from './group-message-rail-types'
import {
  extractGroupRailSenderFilters,
  filterGroupRailItems,
  type GroupRailFilterKey
} from './group-rail-filter'
import { getGroupSenderColor, type GroupRailSenderColor } from './group-rail-sender-color'
import {
  GroupRailFilterChips,
  groupRailItemTitle,
  groupRailRequestBadgeLabel
} from './GroupRailFilterChips'
import { useMessageRailLabels, type MessageRailKind } from './message-rail-labels'

const ROW_PX = 30
const LIST_PAD_TOP_PX = 6
const LIST_PAD_BOTTOM_PX = 6
const MAX_LIST_HEIGHT_PX = 280
const TIME_CLASS = 'text-xs whitespace-nowrap tabular-nums'
const MARK_CLASS = 'bg-transparent p-0 font-semibold text-theme-accent'

export { groupRailItemTitle, groupRailRequestBadgeLabel }

export function GroupRailMessagePanel({
  kind,
  panelRef,
  panelId,
  items,
  activeId,
  colorMap,
  mode,
  focusRequest,
  onPick,
  onEscape,
  onPromote,
  onFocusLeave,
  onPointerEnter,
  onPointerLeave
}: {
  kind: MessageRailKind
  panelRef: React.RefObject<HTMLDivElement | null>
  panelId: string
  items: readonly GroupMessageRailItem[]
  activeId: string | null
  colorMap: ReadonlyMap<string, GroupRailSenderColor>
  mode: NativeChatRailListMode
  focusRequest: number
  onPick: (id: string) => void
  onEscape: () => void
  onPromote: () => void
  onFocusLeave: () => void
  onPointerEnter: (event: React.PointerEvent) => void
  onPointerLeave: (event: React.PointerEvent) => void
}): React.JSX.Element {
  const t = useTranslate()
  const labels = useMessageRailLabels(kind)
  const intlLocale = useIntlLocale()
  const today = useNowSnapshot(30_000, getNativeChatMessageDay)
  const focused = mode === 'focus'
  const [filterKey, setFilterKey] = useState<GroupRailFilterKey>('all')
  const [query, setQuery] = useState('')
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const filterRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const sizerRef = useRef<HTMLDivElement | null>(null)
  const [timeWidth, setTimeWidth] = useState(0)
  const alignRef = useRef<'center' | 'auto'>('center')

  const senderFilters = useMemo(() => extractGroupRailSenderFilters(items), [items])
  const botRequestCount = useMemo(
    () => items.filter((item) => item.requestKind !== 'message').length,
    [items]
  )
  const results = useMemo(
    () => filterGroupRailItems(items, filterKey, query),
    [items, filterKey, query]
  )

  const times = useMemo(() => {
    const formatter = getNativeChatMessageTimeFormatter(intlLocale, today)
    const byId = new Map<string, string>()
    for (const item of items) {
      const date = item.timestamp === null ? null : new Date(item.timestamp)
      if (date && !Number.isNaN(date.getTime())) {
        byId.set(item.id, formatter.formatCompact(date, today.date))
      }
    }
    return byId
  }, [intlLocale, items, today])
  const distinctTimes = useMemo(() => Array.from(new Set(times.values())), [times])

  useLayoutEffect(() => {
    const sizer = sizerRef.current
    if (!sizer) {
      return
    }
    const measure = (): void => setTimeWidth(Math.ceil(sizer.getBoundingClientRect().width))
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(sizer)
    return () => observer.disconnect()
  }, [])

  let highlightIndex = results.findIndex((result) => result.item.id === highlightId)
  if (highlightIndex === -1 && results.length > 0) {
    const active = query.trim() ? -1 : results.findIndex((result) => result.item.id === activeId)
    highlightIndex = active !== -1 ? active : query.trim() ? 0 : results.length - 1
  }

  const optionId = (id: string): string => `${panelId}-opt-${encodeURIComponent(id)}`
  const resultIds = useMemo(() => results.map(({ item }) => item.id), [results])
  const { virtualItems, viewportHeight, totalSize, scrollToIndex } = useWindowedCommandVirtualizer({
    itemKeys: resultIds,
    scrollElement: () => listRef.current,
    estimateSize: () => ROW_PX,
    activeIndex: highlightIndex,
    overscan: 10,
    initialRect: { width: 320, height: MAX_LIST_HEIGHT_PX },
    padding: { start: LIST_PAD_TOP_PX, end: LIST_PAD_BOTTOM_PX }
  })

  useLayoutEffect(() => {
    if (highlightIndex < 0 || viewportHeight === 0) {
      return
    }
    scrollToIndex(highlightIndex, { align: alignRef.current })
    alignRef.current = 'auto'
  }, [highlightIndex, results, viewportHeight, scrollToIndex])

  useLayoutEffect(() => {
    if (focused && focusRequest > 0) {
      filterRef.current?.focus()
    }
  }, [focusRequest, focused])

  const highlighted = highlightIndex < 0 ? undefined : results[highlightIndex]
  const highlightMounted = virtualItems.some((item) => item.index === highlightIndex)

  const move = (step: number): void => {
    const next = results[Math.min(results.length - 1, Math.max(0, highlightIndex + step))]
    if (next) {
      setHighlightId(next.item.id)
    }
  }

  const pickHighlighted = (): void => {
    const list = listRef.current
    if (!highlighted || !list) {
      return
    }
    const listRect = list.getBoundingClientRect()
    if (listRect.height <= 0) {
      onPick(highlighted.item.id)
      return
    }
    const option = document.getElementById(optionId(highlighted.item.id))
    const rect = option?.getBoundingClientRect()
    if (rect && rect.bottom > listRect.top && rect.top < listRect.bottom) {
      onPick(highlighted.item.id)
      return
    }
    scrollToIndex(highlightIndex, { align: 'auto' })
  }

  const hasFilter = filterKey !== 'all' || query.trim().length > 0
  const matchCount = hasFilter
    ? t('components.native-chat.railMatchCount', '{{count}} of {{total}}', {
        count: results.length,
        total: items.length
      })
    : null
  const noMatches =
    results.length === 0 ? t('components.native-chat.railNoMatches', 'No messages match') : null
  const listHeight = Math.min(
    MAX_LIST_HEIGHT_PX,
    Math.max(ROW_PX * 2, items.length * ROW_PX + LIST_PAD_TOP_PX + LIST_PAD_BOTTOM_PX)
  )
  const emptyMessageLabel = t('components.native-chat.railEmptyMessage', 'Message')
  const botRequestBadge = t('bots.groups.rail.botRequestBadge', 'Bot request')
  const delegationBadge = t('bots.groups.rail.delegationBadge', 'Delegation')
  const listId = `${panelId}-list`

  return (
    <div
      ref={panelRef}
      id={panelId}
      role={focused ? 'dialog' : undefined}
      aria-label={focused ? labels.rail : undefined}
      data-group-rail-panel=""
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerDown={(event) => {
        if (event.target !== filterRef.current) {
          event.preventDefault()
        }
      }}
      onFocus={() => {
        if (!focused) {
          onPromote()
        }
      }}
      onBlur={(event) => {
        const next = event.relatedTarget
        if (next instanceof Node && event.currentTarget.contains(next)) {
          return
        }
        if (next === null && !document.hasFocus()) {
          return
        }
        onFocusLeave()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        if (query.length > 0) {
          alignRef.current = 'center'
          setHighlightId(null)
          setQuery('')
          return
        }
        onEscape()
      }}
      className={cn(
        MENU_SURFACE_CLASS,
        'absolute top-1/2 right-[44px] z-20 flex max-h-[70%] w-[332px] -translate-y-1/2 flex-col rounded-[10px] p-0'
      )}
    >
      <div className="relative m-2 mb-0 flex shrink-0 items-center gap-2">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={filterRef}
          density="compact"
          inset="leadingIcon"
          className="flex-1"
          autoComplete="off"
          value={query}
          placeholder={labels.filter}
          aria-label={labels.filter}
          role={focused ? 'combobox' : undefined}
          aria-controls={focused ? listId : undefined}
          aria-expanded={focused ? true : undefined}
          aria-autocomplete={focused ? 'list' : undefined}
          aria-activedescendant={
            focused && highlighted && highlightMounted ? optionId(highlighted.item.id) : undefined
          }
          onChange={(event) => {
            const next = event.target.value
            alignRef.current = next.trim() ? 'auto' : 'center'
            setHighlightId(null)
            setQuery(next)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              move(event.key === 'ArrowDown' ? 1 : -1)
            } else if (event.key === 'Enter') {
              event.preventDefault()
              pickHighlighted()
            }
          }}
        />
        {matchCount === null ? null : (
          <span aria-hidden className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {matchCount}
          </span>
        )}
      </div>

      <GroupRailFilterChips
        filterKey={filterKey}
        totalCount={items.length}
        showBotRequests={kind === 'group' || botRequestCount > 0}
        botRequestCount={botRequestCount}
        senderFilters={senderFilters}
        colorMap={colorMap}
        onSelectFilter={(next) => {
          setHighlightId(null)
          setFilterKey(next)
        }}
      />

      <div role="status" aria-hidden={!focused} className="sr-only">
        {noMatches ?? matchCount}
      </div>

      <div
        ref={listRef}
        className="scrollbar-sleek relative min-h-0 shrink overflow-y-auto overscroll-contain px-2"
        style={{ height: listHeight }}
      >
        {noMatches === null ? null : (
          <p aria-hidden className="px-2 pt-2 text-xs text-muted-foreground">
            {noMatches}
          </p>
        )}
        <div
          id={listId}
          role={focused ? 'listbox' : undefined}
          aria-label={focused ? labels.rail : undefined}
          className="relative w-full"
          style={{ height: totalSize }}
        >
          {virtualItems.map((virtualItem) => {
            const result = results[virtualItem.index]
            if (!result) {
              return null
            }
            const { item } = result
            const selected = virtualItem.index === highlightIndex
            const current = item.id === activeId
            const display = nativeChatRailRowDisplay(
              groupRailItemTitle(item, emptyMessageLabel),
              result.match
            )
            const { mark } = display
            const color = getGroupSenderColor(item.senderId, item.senderRole, colorMap)
            const badge = groupRailRequestBadgeLabel(item, botRequestBadge, delegationBadge)
            return (
              <div
                key={virtualItem.key}
                id={optionId(item.id)}
                data-group-rail-panel-item={item.id}
                role={focused ? 'option' : undefined}
                aria-selected={focused ? selected : undefined}
                aria-setsize={focused ? results.length : undefined}
                aria-posinset={focused ? virtualItem.index + 1 : undefined}
                tabIndex={-1}
                data-selected={focused && selected}
                data-current={current || undefined}
                onPointerMove={() => {
                  if (focused && highlightId !== item.id) {
                    setHighlightId(item.id)
                  }
                }}
                onClick={() => onPick(item.id)}
                className={cn(
                  'jump-palette-item absolute top-0 left-0 flex h-[30px] w-full cursor-pointer items-center gap-2 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                  'data-current:text-foreground data-current:before:absolute data-current:before:top-1/2 data-current:before:left-0.5 data-current:before:h-3.5 data-current:before:w-[3px] data-current:before:-translate-y-1/2 data-current:before:rounded-full data-current:before:bg-theme-accent'
                )}
                style={{ transform: `translateY(${virtualItem.start}px)` }}
              >
                <span aria-hidden className={cn('size-2 shrink-0 rounded-full', color.dotClass)} />
                <span className={cn('min-w-0 flex-1 truncate', current && 'font-semibold')}>
                  {mark === null ? (
                    display.text
                  ) : (
                    <>
                      {display.text.slice(0, mark.start)}
                      <mark className={MARK_CLASS}>{display.text.slice(mark.start, mark.end)}</mark>
                      {display.text.slice(mark.end)}
                    </>
                  )}
                </span>
                {badge ? (
                  <Badge variant="compactOutline" className="max-w-24 shrink-0">
                    <span className="truncate">{badge}</span>
                  </Badge>
                ) : null}
                <span
                  className={cn(TIME_CLASS, 'shrink-0 text-right text-muted-foreground')}
                  style={timeWidth > 0 ? { width: timeWidth } : undefined}
                >
                  {times.get(item.id) ?? ''}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      <div
        ref={sizerRef}
        aria-hidden
        className="pointer-events-none invisible absolute top-0 left-0 h-0 w-max overflow-hidden"
      >
        {distinctTimes.map((time) => (
          <div key={time} className={TIME_CLASS}>
            {time}
          </div>
        ))}
      </div>
    </div>
  )
}
