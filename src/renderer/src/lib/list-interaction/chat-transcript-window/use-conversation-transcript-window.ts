// Shared TanStack Virtual transcript window hook upholding PR #216, PR #220, and native-chat scroll invariants.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { elementScroll, useVirtualizer, type VirtualItem } from '@tanstack/react-virtual'
import { extractPinnedVirtualRange } from '../pinned-virtual-range'
import {
  createProgrammaticScrollMarks,
  type ProgrammaticScrollMarks
} from '../virtualized-scrolling/programmatic-scroll-marks'
import {
  readKeptConversationRowSizes,
  writeKeptConversationRowSizes
} from './conversation-kept-sizes-cache'
import {
  measureVisibleConversationRowElement,
  shouldCompensateConversationRowResize
} from './conversation-transcript-measure'
import { CONVERSATION_VIRTUALIZE_MIN_ROWS } from './conversation-transcript-slots'

export const CONVERSATION_WINDOW_MIN_OVERSCAN = 4
export const CONVERSATION_WINDOW_MAX_OVERSCAN = 4
const DEFAULT_VIEWPORT_WIDTH_PX = 800
const DEFAULT_VIEWPORT_HEIGHT_PX = 680
const AVG_ROW_ESTIMATE_PX = 120
const EMPTY_PINNED_INDEXES: number[] = []

let lastKnownViewportRect = {
  width: DEFAULT_VIEWPORT_WIDTH_PX,
  height: DEFAULT_VIEWPORT_HEIGHT_PX
}

export type ConversationTranscriptWindow = {
  virtualized: boolean
  virtualItems: readonly VirtualItem[]
  totalSize: number
  measureElement: (node: Element | null) => void
  scrollToIndex: (
    index: number,
    options?: { align?: 'start' | 'center' | 'end' | 'auto'; behavior?: 'auto' | 'smooth' }
  ) => void
  scrollToEnd: (behavior?: 'auto' | 'smooth') => void
  getOffsetForIndex: (index: number, align?: 'start' | 'center' | 'end' | 'auto') => number | null
  settleRevealIndex: (index: number, align?: 'start' | 'center' | 'end') => Promise<void>
  programmaticScrollMarks: ProgrammaticScrollMarks
}

export function useConversationTranscriptWindow({
  scrollRef,
  conversationKey,
  count,
  getItemKey,
  estimateSize,
  isVisible = true,
  pinnedIndexes,
  revealIndex = -1,
  suspendVirtualization = false,
  minRows = CONVERSATION_VIRTUALIZE_MIN_ROWS
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  conversationKey: string
  count: number
  getItemKey: (index: number) => string
  estimateSize: (index: number) => number
  isVisible?: boolean
  pinnedIndexes?: readonly number[]
  revealIndex?: number
  suspendVirtualization?: boolean
  minRows?: number
}): ConversationTranscriptWindow {
  const [programmaticScrollMarks] = useState(createProgrammaticScrollMarks)
  const [viewportHeight, setViewportHeight] = useState(() => lastKnownViewportRect.height)

  const [latchedKey, setLatchedKey] = useState<string | null>(() =>
    count >= minRows ? conversationKey : null
  )
  if (count >= minRows && latchedKey !== conversationKey) {
    setLatchedKey(conversationKey)
  }
  const latched = latchedKey === conversationKey || count >= minRows

  const virtualized = latched && !suspendVirtualization

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || !isVisible) {
      return
    }
    const applyRect = (w: number, h: number): void => {
      if (h > 0 && w > 0) {
        lastKnownViewportRect = { width: w, height: h }
        setViewportHeight((prev) => (Math.abs(prev - h) >= 32 ? h : prev))
      }
    }
    if (typeof ResizeObserver === 'undefined') {
      applyRect(scroller.clientWidth, scroller.clientHeight)
      return
    }
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) {
        applyRect(rect.width, rect.height)
      }
    })
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [isVisible, scrollRef])

  const kept = useMemo(() => readKeptConversationRowSizes(conversationKey), [conversationKey])
  const initialMeasurementsCache = useMemo(() => kept?.rows.slice() ?? [], [kept])
  const initialRect = useMemo(() => ({ ...lastKnownViewportRect }), [])
  const initialOffset = useCallback(() => {
    if (!virtualized || count === 0) {
      return 0
    }
    let total = 0
    for (let i = 0; i < count; i += 1) {
      total += estimateSize(i)
    }
    return Math.max(0, total - lastKnownViewportRect.height)
  }, [count, estimateSize, virtualized])

  const resolvedPinned = useMemo(() => {
    if (!virtualized || count === 0) {
      return EMPTY_PINNED_INDEXES
    }
    const set = new Set<number>([count - 1])
    if (revealIndex >= 0 && revealIndex < count) {
      set.add(revealIndex)
    }
    if (pinnedIndexes) {
      for (const index of pinnedIndexes) {
        if (index >= 0 && index < count) {
          set.add(index)
        }
      }
    }
    return [...set]
  }, [count, pinnedIndexes, revealIndex, virtualized])

  const rangeExtractor = useCallback(
    (range: { startIndex: number; endIndex: number; overscan: number; count: number }) =>
      extractPinnedVirtualRange(range, resolvedPinned),
    [resolvedPinned]
  )

  const overscan = Math.min(
    CONVERSATION_WINDOW_MAX_OVERSCAN,
    Math.max(
      CONVERSATION_WINDOW_MIN_OVERSCAN,
      Math.ceil((viewportHeight * 1.25) / AVG_ROW_ESTIMATE_PX)
    )
  )

  const virtualizer = useVirtualizer({
    count: virtualized ? count : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize,
    getItemKey,
    initialRect,
    initialOffset,
    initialMeasurementsCache,
    measureElement: measureVisibleConversationRowElement,
    rangeExtractor,
    overscan,
    useCachedMeasurements: !isVisible,
    anchorTo: 'end',
    followOnAppend: false,
    scrollEndThreshold: -1,
    scrollToFn: (offset, options, instance) => {
      const element = instance.scrollElement
      const previous = element?.scrollTop
      elementScroll(offset, options, instance)
      const landing = element?.scrollTop
      if (previous !== undefined && landing !== undefined && landing !== previous) {
        programmaticScrollMarks.mark(landing)
      }
    }
  })

  useLayoutEffect(() => {
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
      const scrollOffset = instance.scrollOffset ?? 0
      if (item.end > scrollOffset) {
        return false
      }
      return shouldCompensateConversationRowResize({
        item,
        scrollOffset,
        writtenScrollTop: scrollRef.current?.scrollTop ?? scrollOffset,
        revealIndex,
        hasCachedSize: instance.itemSizeCache.has(item.key),
        scrollDirection: instance.scrollDirection
      })
    }
  }, [revealIndex, scrollRef, virtualizer])

  const validatedKeyRef = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!virtualized || !isVisible || validatedKeyRef.current === conversationKey) {
      return
    }
    validatedKeyRef.current = conversationKey
    if (!kept?.width) {
      return
    }
    const width = scrollRef.current?.clientWidth
    if (width && width !== kept.width) {
      virtualizer.measure()
    }
  }, [conversationKey, isVisible, kept, scrollRef, virtualized, virtualizer])

  useLayoutEffect(
    () => () => {
      if (!virtualized) {
        return
      }
      const measured = virtualizer.measurementsCache.filter((item) =>
        virtualizer.itemSizeCache.has(item.key)
      )
      if (measured.length > 0) {
        writeKeptConversationRowSizes(conversationKey, {
          width: lastKnownViewportRect.width,
          rows: measured
        })
      }
    },
    [conversationKey, scrollRef, virtualized, virtualizer]
  )

  const measureElement = useCallback(
    (node: Element | null) => {
      if (virtualized && isVisible && node) {
        virtualizer.measureElement(node)
      }
    },
    [isVisible, virtualized, virtualizer]
  )

  const scrollToIndex = useCallback(
    (
      index: number,
      options?: { align?: 'start' | 'center' | 'end' | 'auto'; behavior?: 'auto' | 'smooth' }
    ) => {
      if (!virtualized || count === 0) {
        return
      }
      virtualizer.scrollToIndex(Math.max(0, Math.min(count - 1, index)), {
        align: options?.align ?? 'center',
        behavior: options?.behavior ?? 'auto'
      })
    },
    [count, virtualized, virtualizer]
  )

  const scrollToEnd = useCallback(
    (behavior: 'auto' | 'smooth' = 'auto') => {
      const container = scrollRef.current
      if (!container || !isVisible) {
        return
      }
      if (virtualized && virtualizer.scrollElement && count > 0) {
        virtualizer.scrollToIndex(count - 1, { align: 'end', behavior })
        return
      }
      const target = Math.max(0, container.scrollHeight - container.clientHeight)
      if (behavior === 'smooth' && typeof container.scrollTo === 'function') {
        container.scrollTo({ top: target, behavior })
      } else {
        container.scrollTop = target
      }
    },
    [count, isVisible, scrollRef, virtualized, virtualizer]
  )

  const getOffsetForIndex = useCallback(
    (index: number, align: 'start' | 'center' | 'end' | 'auto' = 'start'): number | null =>
      !virtualized || index < 0 || index >= count
        ? null
        : (virtualizer.getOffsetForIndex(index, align)?.[0] ?? null),
    [count, virtualized, virtualizer]
  )

  const settleRevealIndex = useCallback(
    async (index: number, align: 'start' | 'center' | 'end' = 'center'): Promise<void> => {
      if (!virtualized || count === 0) {
        return
      }
      const clamped = Math.max(0, Math.min(count - 1, index))
      virtualizer.scrollToIndex(clamped, { align, behavior: 'auto' })
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve())
      })
      virtualizer.scrollToIndex(clamped, { align, behavior: 'auto' })
    },
    [count, virtualized, virtualizer]
  )

  return {
    virtualized,
    virtualItems: virtualized ? virtualizer.getVirtualItems() : [],
    totalSize: virtualized ? virtualizer.getTotalSize() : 0,
    measureElement,
    scrollToIndex,
    scrollToEnd,
    getOffsetForIndex,
    settleRevealIndex,
    programmaticScrollMarks
  }
}
