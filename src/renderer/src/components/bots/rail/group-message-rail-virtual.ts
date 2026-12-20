// O(log N) active-item lookup for virtualized group message rails.
import type { GroupMessageRailItem } from './group-message-rail-types'

const GROUP_RAIL_FOLD_PX = 48
const GROUP_RAIL_BOTTOM_EPSILON_PX = 24

export type VirtualizedGroupRailAdapter = {
  slotIndexByMessageId: ReadonlyMap<string, number>
  getOffsetForIndex: (index: number, align?: 'start' | 'center' | 'end' | 'auto') => number | null
  revealMessage: (
    messageId: string,
    options?: { align?: 'start' | 'center' | 'end'; highlight?: boolean }
  ) => void
}

export function findActiveVirtualizedRailId(
  items: readonly GroupMessageRailItem[],
  scroller: HTMLElement,
  virt: VirtualizedGroupRailAdapter
): string | null {
  const { scrollTop, clientHeight, scrollHeight } = scroller
  if (
    scrollHeight > clientHeight &&
    scrollHeight - clientHeight - scrollTop <= GROUP_RAIL_BOTTOM_EPSILON_PX
  ) {
    return items.at(-1)?.id ?? null
  }
  let low = 0
  let high = items.length - 1
  let bestId: string | null = null
  while (low <= high) {
    const mid = (low + high) >> 1
    const item = items[mid]!
    const slotIndex = virt.slotIndexByMessageId.get(item.scrollKey)
    const offset = slotIndex !== undefined ? virt.getOffsetForIndex(slotIndex, 'start') : null
    if (offset === null) {
      low = mid + 1
      continue
    }
    if (offset - scrollTop <= GROUP_RAIL_FOLD_PX) {
      bestId = item.id
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return bestId ?? items[0]?.id ?? null
}
