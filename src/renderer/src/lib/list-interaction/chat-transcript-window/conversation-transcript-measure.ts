// Zero-forced-layout measurement and above-viewport-only resize compensation helpers for virtualized transcripts.
import { measureElement as defaultMeasureElement, type Virtualizer } from '@tanstack/react-virtual'

const UNSEEN_SCROLL_PX = 2
type VirtualizerInstance = Virtualizer<HTMLDivElement, Element>

/**
 * Guard against measuring hidden/0x0 elements (PR #220 Invariant 3) and avoid synchronous forced
 * layout during scroll or seeded-cache mount when ResizeObserver will report exact box sizes.
 */
export function measureVisibleConversationRowElement(
  element: Element,
  entry: ResizeObserverEntry | undefined,
  instance: VirtualizerInstance
): number {
  const index = instance.indexFromElement(element)
  const key = instance.options.getItemKey(index)
  if (instance.options.useCachedMeasurements) {
    return instance.itemSizeCache.get(key) ?? instance.options.estimateSize(index)
  }
  const box = entry?.borderBoxSize?.[0]
  if (box) {
    if (box.inlineSize <= 0 || box.blockSize <= 0) {
      return instance.itemSizeCache.get(key) ?? instance.options.estimateSize(index)
    }
    return Math.round(box.blockSize)
  }
  if (entry === undefined) {
    const cached = instance.itemSizeCache.get(key)
    if (cached !== undefined) {
      return cached
    }
    // Avoid synchronous forced layout during mount/scroll when ResizeObserver will report exact box sizes.
    if (typeof ResizeObserver !== 'undefined') {
      return instance.options.estimateSize(index)
    }
  }
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) {
    return instance.itemSizeCache.get(key) ?? instance.options.estimateSize(index)
  }
  return defaultMeasureElement(element, entry, instance)
}

/** Compensate only rows strictly above the viewport, never a reveal target's initial measure or backward scroll. */
export function shouldCompensateConversationRowResize({
  item,
  scrollOffset,
  writtenScrollTop,
  revealIndex,
  hasCachedSize,
  scrollDirection
}: {
  item: { index: number; end: number }
  scrollOffset: number
  writtenScrollTop: number
  revealIndex: number
  hasCachedSize: boolean
  scrollDirection: 'forward' | 'backward' | null
}): boolean {
  if (Math.abs(writtenScrollTop - scrollOffset) > UNSEEN_SCROLL_PX) {
    return false
  }
  if (item.index === revealIndex && !hasCachedSize) {
    return false
  }
  if (item.end > scrollOffset) {
    return false
  }
  return scrollDirection !== 'backward' || !hasCachedSize
}
