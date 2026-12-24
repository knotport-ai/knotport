// Where the page switcher's capsule and tabs stand, for any sidebar width.
import { clamp, mix } from './sidebar-motion'

export const SEARCH_BUTTON_SIZE = 34
const TRACK_PADDING = 3
const TAB_GAP = 5
const TABS = 3
const ICON = 16
/** What an open tab keeps clear on each side of its icon and label. */
const CAPSULE_PADDING = 12

export type ToolbarGeometry = {
  trackWidth: number
  /** A tab showing its icon only. */
  tab: number
  /** The open tab, under the capsule. */
  capsule: number
  /** The widest a label, with the gap after its icon, may unfold to. */
  label: number
}

export function toolbarGeometry(trackWidth: number): ToolbarGeometry {
  const room = Math.max(0, trackWidth - 2 * TRACK_PADDING - (TABS - 1) * TAB_GAP)
  const tab = clamp((room * 44) / 204, 28, 88)
  const capsule = Math.max(ICON, room - (TABS - 1) * tab)
  return {
    trackWidth,
    tab,
    capsule,
    label: Math.max(0, capsule - ICON - 2 * CAPSULE_PADDING)
  }
}

export function capsuleEdges(
  geometry: ToolbarGeometry,
  index: number
): { left: number; right: number } {
  const left = TRACK_PADDING + index * (geometry.tab + TAB_GAP)
  return { left, right: left + geometry.capsule }
}

/** The capsule while fingers or the pointer hold it between pages: its leading edge runs ahead, the other lags. */
export function draggedCapsule(
  geometry: ToolbarGeometry,
  position: number,
  direction: number
): { left: number; right: number } {
  const last = TABS - 1
  const at = clamp(position, 0, last)
  const forward = direction >= 0
  const from = clamp(forward ? Math.floor(at) : Math.ceil(at), 0, last)
  const to = clamp(from + (forward ? 1 : -1), 0, last)
  const travelled = clamp(Math.abs(at - from), 0, 1)
  const lead = travelled ** 0.72
  const trail = travelled ** 1.45
  const a = capsuleEdges(geometry, from)
  const b = capsuleEdges(geometry, to)
  return forward
    ? { left: mix(a.left, b.left, trail), right: mix(a.right, b.right, lead) }
    : { left: mix(a.left, b.left, lead), right: mix(a.right, b.right, trail) }
}

/** How far open each label is while a drag holds the switcher at `position`. */
export function draggedReveal(position: number): [number, number, number] {
  const at = clamp(position, 0, TABS - 1)
  const openness = (index: number): number => clamp(1 - Math.abs(at - index), 0, 1)
  return [openness(0), openness(1), openness(2)]
}

/** Tab widths always fill the track: the open tab's spare width goes to whichever labels are unfolding. */
export function tabWidths(geometry: ToolbarGeometry, reveal: readonly number[]): number[] {
  const total = reveal.reduce((sum, value) => sum + value, 0)
  const spare = geometry.capsule - geometry.tab
  return reveal.map((value) => geometry.tab + spare * (total < 1e-3 ? 1 / TABS : value / total))
}

const EDGE_RESISTANCE = 0.3

/** A page position dragged past the first or last page gives way at 0.3 of the drag. */
export function rubberBand(position: number): number {
  const last = TABS - 1
  return position < 0
    ? position * EDGE_RESISTANCE
    : position > last
      ? last + (position - last) * EDGE_RESISTANCE
      : position
}

/** The page a drag from `from` lands on; past `threshold` of the way, the next one takes over. */
export function landingPage(from: number, position: number, threshold: number): number {
  const travelled = position - from
  if (Math.abs(travelled) < threshold) {
    return from
  }
  return clamp(Math.round(position + Math.sign(travelled) * (0.5 - threshold)), 0, TABS - 1)
}
