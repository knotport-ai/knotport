import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import {
  GROUP_RAIL_MAX_TICKS,
  groupRailTickCapacity,
  type GroupMessageRailItem
} from './group-message-rail-types'
import { buildGroupSenderColorMap, type GroupRailSenderColor } from './group-rail-sender-color'
import {
  findActiveVirtualizedRailId,
  type VirtualizedGroupRailAdapter
} from './group-message-rail-virtual'

export type { VirtualizedGroupRailAdapter }

export const GROUP_RAIL_MIN_WIDTH_PX = 512
const GROUP_RAIL_IDLE_MS = 60
const GROUP_RAIL_JUMP_LOCK_MS = 450
const GROUP_RAIL_FLASH_MS = 1200
const GROUP_RAIL_FOLD_PX = 48
const GROUP_RAIL_BOTTOM_EPSILON_PX = 24

export type GroupRailScrollPosition = {
  id: string
  top: number
  bottom: number
}

export function findActiveGroupRailItem({
  positions,
  scrollTop,
  clientHeight,
  scrollHeight
}: {
  positions: readonly GroupRailScrollPosition[]
  scrollTop: number
  clientHeight: number
  scrollHeight: number
}): string | null {
  if (positions.length === 0) {
    return null
  }
  if (
    scrollHeight > clientHeight &&
    scrollHeight - clientHeight - scrollTop <= GROUP_RAIL_BOTTOM_EPSILON_PX
  ) {
    return positions.at(-1)?.id ?? null
  }
  let fold: GroupRailScrollPosition | undefined
  for (const pos of positions) {
    if (pos.top <= GROUP_RAIL_FOLD_PX) {
      fold = pos
    } else {
      break
    }
  }
  if (fold) {
    return fold.id
  }
  const firstVisible = positions.find((pos) => pos.bottom > 0)
  return firstVisible?.id ?? positions[0]?.id ?? null
}

function findScrollTargetElement(scroller: HTMLElement, scrollKey: string): HTMLElement | null {
  const escaped = CSS.escape(scrollKey)
  return scroller.querySelector<HTMLElement>(
    `[data-group-rail-anchor="${escaped}"], [data-native-chat-message-id="${escaped}"], [data-inline-delegation="${escaped}"]`
  )
}

export type GroupMessageRailState = {
  items: readonly GroupMessageRailItem[]
  maxTicks: number
  listMode: boolean
  activeId: string | null
  wideEnough: boolean
  visible: boolean
  previewId: string | null
  focusId: string | null
  colorMap: ReadonlyMap<string, GroupRailSenderColor>
  onActivate: (id: string) => void
  onFocusItem: (id: string | null) => void
  onPreview: (id: string | null) => void
  jumpToItem: (item: GroupMessageRailItem) => void
}

export function useGroupMessageRail({
  scrollRef,
  items,
  onBeforeScroll,
  virtualizedRail
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  items: readonly GroupMessageRailItem[]
  onBeforeScroll?: () => void
  virtualizedRail?: VirtualizedGroupRailAdapter | null
}): GroupMessageRailState {
  const [activeId, setActiveId] = useState<string | null>(() => items.at(-1)?.id ?? null)
  const [wideEnough, setWideEnough] = useState(true)
  const [maxTicks, setMaxTicks] = useState(GROUP_RAIL_MAX_TICKS)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)

  const itemsRef = useRef(items)
  const jumpLockUntilRef = useRef(0)
  const idleTimerRef = useRef<number | null>(null)
  const flashTimerRef = useRef<number | null>(null)
  const flashedElementRef = useRef<HTMLElement | null>(null)
  const onBeforeScrollRef = useRef(onBeforeScroll)
  const virtualizedRailRef = useRef(virtualizedRail ?? null)

  useEffect(() => {
    itemsRef.current = items
  }, [items])

  useEffect(() => {
    onBeforeScrollRef.current = onBeforeScroll
    virtualizedRailRef.current = virtualizedRail ?? null
  }, [onBeforeScroll, virtualizedRail])

  const readActiveId = useCallback(() => {
    if (Date.now() < jumpLockUntilRef.current) {
      return
    }
    const scroller = scrollRef.current
    const currentItems = itemsRef.current
    if (!scroller || currentItems.length === 0) {
      setActiveId(null)
      return
    }
    const virt = virtualizedRailRef.current
    if (virt) {
      setActiveId(findActiveVirtualizedRailId(currentItems, scroller, virt))
      return
    }
    const positions: GroupRailScrollPosition[] = []
    const scrollerRect = scroller.getBoundingClientRect()
    for (const item of currentItems) {
      const target = findScrollTargetElement(scroller, item.scrollKey)
      if (!target) {
        continue
      }
      const rect = target.getBoundingClientRect()
      positions.push({
        id: item.id,
        top: rect.top - scrollerRect.top,
        bottom: rect.bottom - scrollerRect.top
      })
    }
    const next = findActiveGroupRailItem({
      positions,
      scrollTop: scroller.scrollTop,
      clientHeight: scroller.clientHeight,
      scrollHeight: scroller.scrollHeight
    })
    setActiveId(
      (prev) =>
        next ??
        (currentItems.some((item) => item.id === prev) ? prev : (currentItems.at(-1)?.id ?? null))
    )
  }, [scrollRef])

  const scheduleRead = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current)
    }
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = null
      readActiveId()
    }, GROUP_RAIL_IDLE_MS)
  }, [readActiveId])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) {
      return
    }
    scheduleRead()
    element.addEventListener('scroll', scheduleRead, { passive: true })
    return () => {
      element.removeEventListener('scroll', scheduleRead)
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = null
      }
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current)
        flashTimerRef.current = null
      }
      if (flashedElementRef.current) {
        flashedElementRef.current.removeAttribute('data-group-rail-flash')
        flashedElementRef.current = null
      }
    }
  }, [scheduleRead, scrollRef])

  useEffect(() => {
    readActiveId()
  }, [items, readActiveId])

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element || typeof ResizeObserver === 'undefined') {
      return
    }
    const apply = (width: number, height: number): void => {
      if (width <= 0 || height <= 0) {
        return
      }
      const nextWide = width >= GROUP_RAIL_MIN_WIDTH_PX
      const nextTicks = groupRailTickCapacity(height)
      setWideEnough((prev) => (prev === nextWide ? prev : nextWide))
      setMaxTicks((prev) => (prev === nextTicks ? prev : nextTicks))
    }
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) {
        flushSync(() => apply(rect.width, rect.height))
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [scrollRef])

  const onActivate = useCallback((id: string) => {
    jumpLockUntilRef.current = Date.now() + GROUP_RAIL_JUMP_LOCK_MS
    setActiveId(id)
  }, [])

  const jumpToItem = useCallback(
    (item: GroupMessageRailItem) => {
      onActivate(item.id)
      const virt = virtualizedRailRef.current
      if (virt) {
        onBeforeScrollRef.current?.()
        virt.revealMessage(item.scrollKey, { align: 'start', highlight: true })
        return
      }
      const scroller = scrollRef.current
      if (!scroller) {
        return
      }
      const target = findScrollTargetElement(scroller, item.scrollKey)
      if (!target) {
        return
      }
      onBeforeScrollRef.current?.()
      const scrollerRect = scroller.getBoundingClientRect()
      const targetRect = target.getBoundingClientRect()
      const behavior = motionSafeScrollBehavior()
      if (typeof scroller.scrollTo === 'function' && scrollerRect.height > 0) {
        const top = Math.max(0, scroller.scrollTop + (targetRect.top - scrollerRect.top) - 24)
        scroller.scrollTo({ top, behavior })
      } else if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'center', behavior })
      }

      if (flashedElementRef.current && flashedElementRef.current !== target) {
        flashedElementRef.current.removeAttribute('data-group-rail-flash')
      }
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current)
      }
      target.setAttribute('data-group-rail-flash', 'true')
      flashedElementRef.current = target
      flashTimerRef.current = window.setTimeout(() => {
        target.removeAttribute('data-group-rail-flash')
        if (flashedElementRef.current === target) {
          flashedElementRef.current = null
        }
        flashTimerRef.current = null
      }, GROUP_RAIL_FLASH_MS)
    },
    [onActivate, scrollRef]
  )

  const colorMap = useMemo(() => buildGroupSenderColorMap(items), [items])

  return useMemo(
    () => ({
      items,
      maxTicks,
      listMode: items.length > maxTicks,
      activeId,
      wideEnough,
      visible: wideEnough && items.length > 0,
      previewId,
      focusId,
      colorMap,
      onActivate,
      onFocusItem: setFocusId,
      onPreview: setPreviewId,
      jumpToItem
    }),
    [items, maxTicks, activeId, wideEnough, previewId, focusId, colorMap, onActivate, jumpToItem]
  )
}
