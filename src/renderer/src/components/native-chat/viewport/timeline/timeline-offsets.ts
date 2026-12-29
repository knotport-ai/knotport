// Where each message sits in the transcript, and which one the reader is on. The reading line slides
// down the viewport as the chat scrolls (top of the pane at the oldest message, bottom at the
// newest), so every message is reachable and the row being read sits level with the bar.
import { clamp } from './timeline-drum-geometry'

/** What a chat keeps above its first row: its inset, and the button that loads older messages. */
const FIRST_ROW_ROOM_PX = 96

export type TimelineScrollBox = { scrollTop: number; scrollHeight: number; clientHeight: number }

/** Row starts in scroll coordinates, oldest first, never decreasing. Unloaded history reads as -1;
 *  a loaded row whose place is not known yet takes a share of the gap around it. */
export function timelineOffsets(
  starts: readonly (number | null)[],
  unloaded: number
): Float64Array {
  const offsets = new Float64Array(starts.length)
  offsets.fill(-1, 0, unloaded)
  let known = unloaded
  let previous = 0
  for (let index = unloaded; index <= starts.length; index += 1) {
    const start = index === starts.length ? null : starts[index]!
    if (start === null && index < starts.length) {
      continue
    }
    const next = start === null ? previous : Math.max(previous, start)
    for (let gap = known; gap < index; gap += 1) {
      offsets[gap] = previous + ((next - previous) * (gap - known + 1)) / (index - known + 1)
    }
    if (index < starts.length) {
      offsets[index] = next
      known = index + 1
      previous = next
    }
  }
  // The first row reads from the top of the chat. A drum of requests alone can start further down,
  // below replies to one that is not loaded.
  if (unloaded < offsets.length && (starts[unloaded] ?? 0) <= FIRST_ROW_ROOM_PX) {
    offsets[unloaded] = 0
  }
  return offsets
}

const travel = ({ scrollHeight, clientHeight }: TimelineScrollBox): number =>
  Math.max(0, scrollHeight - clientHeight)

/** The message on the reading line: the newest one that starts at or above it. */
export function timelineReadingIndex(offsets: Float64Array, box: TimelineScrollBox): number {
  const max = travel(box)
  const last = offsets.length - 1
  if (max <= 1 || box.scrollTop >= max - 2) {
    return last
  }
  const scale = box.scrollHeight / max
  // Scroll positions snap to device pixels, which the reading line magnifies.
  const line = Math.max(0, box.scrollTop) * scale + 1 + scale
  let low = 0
  let high = last
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (offsets[mid]! <= line) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return low
}

/** The scroll position for a place between messages; both ends reach both ends of the chat. */
export function timelineScrollTopFor(
  offsets: Float64Array,
  view: number,
  box: TimelineScrollBox
): number {
  const max = travel(box)
  const last = offsets.length - 1
  if (view >= last) {
    return max
  }
  const index = clamp(Math.floor(view), 0, last)
  const start = Math.max(0, offsets[index]!)
  const end = index + 1 >= last ? box.scrollHeight : Math.max(0, offsets[index + 1]!)
  const line = start + (end - start) * clamp(view - index, 0, 1)
  return clamp((line * max) / Math.max(1, box.scrollHeight), 0, max)
}

/** Where a jump rests: the message's first line on the reading line, or the chat's end when the
 *  newest message is short enough to read from there. */
export function timelineLandingTop(
  offsets: Float64Array,
  index: number,
  box: TimelineScrollBox
): number {
  const start = Math.max(0, offsets[index]!)
  const max = travel(box)
  if (index === offsets.length - 1 && box.scrollHeight - start <= box.clientHeight * 0.7) {
    return max
  }
  return clamp((start * max) / Math.max(1, box.scrollHeight), 0, max)
}
