// Compares a transcript before and after a commit: how far each row is from where it was drawn.
import type { Box } from './bubble-vapor'
import { allIn } from './transcript-change'
import { boxOf, dateLabelOf, messageIdsOf, visualOf } from './transcript-rows'

export type ItemBefore = {
  item: HTMLElement
  row: HTMLElement | null
  ids: readonly string[]
  visual: HTMLElement
  rect: Box
  bottom: number
}
export type RowOffset = { distance: number; rect: Box }

/** Measured by bottom edge: a row that gains or loses its sender line grows upward, while its bubble
 *  keeps its distance to the bottom. */
export function measureOffsets(
  itemsNow: readonly HTMLElement[],
  {
    items,
    returned,
    viewport
  }: { items: readonly ItemBefore[]; returned: ReadonlySet<string>; viewport: Box }
): Map<HTMLElement, RowOffset> {
  const before = new Map(items.map(({ item, bottom }) => [item, bottom]))
  const dates = new Map<string, number>()
  for (const { item, bottom } of items) {
    const label = item.isConnected ? null : dateLabelOf(item)
    if (label) {
      dates.set(label, bottom)
    }
  }
  const limit = viewport.height
  const measured = itemsNow.map((item) => {
    const rect = boxOf(visualOf(item))
    // A date line is rebuilt when its first message changes. It is still the same line.
    const from = before.get(item) ?? dates.get(dateLabelOf(item) ?? '')
    const distance =
      from === undefined ? null : Math.max(-limit, Math.min(limit, from - (rect.top + rect.height)))
    return { item, rect, distance }
  })
  let previous: number | null = null
  const offsets = new Map<HTMLElement, RowOffset>()
  measured.forEach(({ item, rect, distance }, index) => {
    // A row entering the window moves with its neighbors.
    const resolved =
      distance ??
      previous ??
      measured.slice(index + 1).find((next) => next.distance !== null)?.distance ??
      0
    previous = distance ?? previous
    offsets.set(item, { distance: allIn(messageIdsOf(item), returned) ? 0 : resolved, rect })
  })
  return offsets
}

/** How far the first row still present below a leaving message has to glide. */
export function rideOf(
  below: readonly HTMLElement[],
  offsets: ReadonlyMap<HTMLElement, RowOffset>
): number {
  const neighbor = below.find((item) => offsets.has(item))
  return (neighbor && offsets.get(neighbor)?.distance) ?? 0
}
