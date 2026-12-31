// What one tick of a chat's timeline stands for, the same in every kind of chat.
import { nativeChatFindQuery } from '../find/native-chat-find-query'

export type TimelineDecision = 'open' | 'settled'

export type TimelineItem = {
  id: string
  /** The transcript row it lives in: the message id its row carries. */
  rowId: string
  /** Its row in a virtual transcript; null for history that is not loaded. */
  slotIndex: number | null
  senderKey: string
  senderName: string
  timestamp: number | null
  /** One line of preview prose. */
  text: string
  /** Everything Find may match; `text` when absent. Read only while searching. */
  readSearchText?: () => string
  hasFile?: boolean
  decision?: TimelineDecision | null
  /** It is drawn inside "N updates", which opens as a jump lands on it. */
  inUpdates?: true
  /** A person asked this. Only these get a tick until a search reaches for every message; one whose
   *  writer is not known for certain gets none. */
  humanRequest?: boolean
}

/** What a drum's items are: what people asked, or every message there is. */
export type TimelineScope = 'requests' | 'all'

export const TIMELINE_FILTERS = ['all', 'files', 'decisions', 'starred'] as const
export type TimelineFilter = (typeof TIMELINE_FILTERS)[number]

export type TimelineSearch = { filter: TimelineFilter; query: string }

/** Whether a search asks for anything; an open one that is still blank does not. */
export function timelineSearchAsks({ filter, query }: TimelineSearch): boolean {
  return filter !== 'all' || nativeChatFindQuery(query) !== ''
}

const searchable = new WeakMap<TimelineItem, string>()

function searchTextOf(item: TimelineItem): string {
  let text = searchable.get(item)
  if (text === undefined) {
    text = `${item.text}\n${item.readSearchText?.() ?? ''}`.toLocaleLowerCase()
    searchable.set(item, text)
  }
  return text
}

function passes(item: TimelineItem, filter: TimelineFilter, stars: ReadonlySet<string>): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'files':
      return item.hasFile === true
    case 'decisions':
      return Boolean(item.decision)
    case 'starred':
      return stars.has(item.rowId)
  }
}

/** Where the message at `index` is in another list of the same chat; one that list leaves out is at
 *  the last message before it that it keeps. */
export function timelinePlaceAcross(
  from: readonly TimelineItem[],
  index: number,
  to: readonly TimelineItem[]
): number {
  const places = new Map(to.map((item, place) => [item.id, place]))
  for (let at = index; at >= 0; at -= 1) {
    const place = places.get(from[at]!.id)
    if (place !== undefined) {
      return place
    }
  }
  return 0
}

/** Indexes of the items a search keeps, oldest first; null when nothing is being searched for. */
export function timelineHits(
  items: readonly TimelineItem[],
  search: TimelineSearch,
  stars: ReadonlySet<string>
): readonly number[] | null {
  if (!timelineSearchAsks(search)) {
    return null
  }
  const query = nativeChatFindQuery(search.query).toLocaleLowerCase()
  const hits: number[] = []
  for (const [index, item] of items.entries()) {
    if (passes(item, search.filter, stars) && (!query || searchTextOf(item).includes(query))) {
      hits.push(index)
    }
  }
  return hits
}

/** The next hit from where the reader is: strictly past a hit already stepped to, else from it. */
export function timelineHitStep(
  hits: readonly number[],
  { current, reading }: { current: number | null; reading: number },
  direction: -1 | 1
): number | null {
  const from = current ?? reading - direction * 0.5
  return (
    (direction < 0 ? hits.findLast((index) => index < from) : hits.find((index) => index > from)) ??
    null
  )
}

/** The snippet starts a little before its match when the match would otherwise be cut off. */
export function timelineSnippet(
  text: string,
  query: string
): { before: string; match: string; after: string } {
  const search = nativeChatFindQuery(query).trim().toLocaleLowerCase()
  const at = search ? text.toLocaleLowerCase().indexOf(search) : -1
  if (at < 0) {
    return { before: text, match: '', after: '' }
  }
  let start = 0
  if (at > 30) {
    const space = text.lastIndexOf(' ', at - 12)
    start = space > 0 ? space + 1 : at - 16
  }
  const end = at + search.length
  return {
    before: `${start > 0 ? '…' : ''}${text.slice(start, at)}`,
    match: text.slice(at, end),
    after: text.slice(end)
  }
}
