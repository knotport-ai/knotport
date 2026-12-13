import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { Range } from '@tanstack/react-virtual'
import { useSidebarRowsVirtualizer } from '@/components/sidebar/worktree-list/viewport/use-virtualizer'
import { extractPinnedVirtualRange } from '@/lib/list-interaction/pinned-virtual-range'
import { measureVirtualRowRetainingHiddenSize } from '@/lib/list-interaction/virtualized-hidden-row-measurement'
import { flowSpacers } from './BotSidebarVirtualRows'

const CHAT_ROW_HEIGHT = 24
const CHAT_ROW_GAP = 4

export function VirtualBotChatRows({
  rows,
  activeId,
  revealId
}: {
  rows: ReactElement[]
  activeId?: string
  revealId?: string
}): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const [margin, setMargin] = useState(0)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const getList = useCallback(
    () => root.current?.closest<HTMLDivElement>('[data-bot-sidebar-list="bots"]') ?? null,
    []
  )
  useLayoutEffect(() => {
    const list = getList()
    const node = root.current
    if (!list || !node) {
      return
    }
    const updateMargin = (): void => {
      if (list.clientHeight > 0) {
        setMargin(
          Math.round(
            node.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop
          )
        )
      }
    }
    updateMargin()
    const observer = new ResizeObserver(updateMargin)
    observer.observe(list)
    const flow = node.closest('[data-bot-sidebar-flow]')
    if (flow) {
      observer.observe(flow)
    }
    return () => observer.disconnect()
  }, [getList])

  const indexById = useMemo(() => new Map(rows.map((row, index) => [row.key, index])), [rows])
  const rangeExtractor = useCallback(
    (range: Range) =>
      extractPinnedVirtualRange(
        range,
        [activeId, revealId, focusedId].map((id) => (id ? indexById.get(id) : undefined))
      ),
    [activeId, revealId, focusedId, indexById]
  )
  const { virtualizer, virtualRows, totalSize } = useSidebarRowsVirtualizer<Element>({
    count: rows.length,
    getScrollElement: getList,
    getItemKey: (index) => rows[index]!.key ?? index,
    estimateSize: () => CHAT_ROW_HEIGHT,
    gap: CHAT_ROW_GAP,
    scrollMargin: margin,
    overscan: 8,
    rangeExtractor,
    measureElement: measureVirtualRowRetainingHiddenSize
  })
  const { gaps, tail } = flowSpacers(
    virtualRows.map(({ start, end }) => ({ start: start - margin, end: end - margin })),
    totalSize
  )
  return (
    <div ref={root} className="shrink-0">
      {virtualRows.map(({ index, key }, position) => (
        <div key={key} style={{ paddingTop: gaps[position] }}>
          <div
            ref={virtualizer.measureElement}
            data-index={index}
            onFocus={() => setFocusedId(rows[index]!.key)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                setFocusedId((current) => (current === rows[index]!.key ? null : current))
              }
            }}
          >
            {rows[index]}
          </div>
        </div>
      ))}
      {tail > 0 ? <div aria-hidden style={{ height: tail }} /> : null}
    </div>
  )
}
