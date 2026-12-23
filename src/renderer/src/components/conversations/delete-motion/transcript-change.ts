// Tells what a commit did to a transcript: which messages left or came back, and which new elements
// stand for rows that were there before.
import { messageIdsOf } from './transcript-rows'

export type TranscriptChange = {
  kind: 'exit' | 'restore'
  removed: ReadonlySet<string>
  returned: ReadonlySet<string>
}

const NONE: ReadonlySet<string> = new Set()

/** `left` holds messages seen leaving, so one that comes back is told apart from a new one. */
export function transcriptChange(
  previousIds: readonly string[],
  nextIds: readonly string[],
  left: ReadonlySet<string>
): TranscriptChange | null {
  const previous = new Set(previousIds)
  const next = new Set(nextIds)
  const removed = new Set(previousIds.filter((id) => !next.has(id)))
  const added = nextIds.filter((id) => !previous.has(id))
  if (removed.size > 0) {
    // A page that replaces another is new content, not a deletion.
    return added.length === 0 ? { kind: 'exit', removed, returned: NONE } : null
  }
  const returned = new Set(added.filter((id) => left.has(id)))
  return returned.size > 0 ? { kind: 'restore', removed, returned } : null
}

export const allIn = (ids: readonly string[], set: ReadonlySet<string>): boolean =>
  ids.length > 0 && ids.every((id) => set.has(id))

/** A burst is keyed by its first message, so its other rows are rebuilt when that one leaves. Maps
 *  each row that was replaced to the lowest one that now shows a message of it. */
export function renewedItems(
  before: readonly { item: HTMLElement; ids: readonly string[] }[],
  items: readonly HTMLElement[]
): Map<HTMLElement, HTMLElement> {
  const now = new Set(items)
  const kept = new Set(before.map(({ item }) => item))
  const replaced = new Map<string, HTMLElement>()
  for (const { item, ids } of before) {
    for (const id of now.has(item) ? [] : ids) {
      replaced.set(id, item)
    }
  }
  const renewed = new Map<HTMLElement, HTMLElement>()
  for (const item of replaced.size > 0 ? items.toReversed() : []) {
    const old = kept.has(item)
      ? undefined
      : messageIdsOf(item)
          .toReversed()
          .map((id) => replaced.get(id))
          .find((candidate) => candidate && !renewed.has(candidate))
    if (old) {
      renewed.set(old, item)
    }
  }
  return renewed
}
