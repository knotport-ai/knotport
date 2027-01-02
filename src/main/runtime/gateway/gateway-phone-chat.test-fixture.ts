// What a phone keeps of a bot's chat while it reads it again and again: the newest page under the rows it
// already has, and pages above those. The same steps the phone apps take, so a row the gateway sent once
// and never spoke of again stays here as it does there.
import { drawnRows, type DrawnRow } from './gateway-presentation-reading.test-fixture'
import type { GatewayThread } from './gateway-thread-reader'

type Messages = GatewayThread['messages']
type Rows = NonNullable<GatewayThread['presentation']>['rows']
export type PhoneChat = { messages: Messages; rows: Rows; omitted: string[] }

const updatesOf = ({ updates }: Messages[number]): string[] => (updates ?? []).map(({ id }) => id)
const shownBy = (row: Rows[number]): string | undefined =>
  row.type !== 'row' ? undefined : 'ref' in row ? row.ref : row.inline.id

/** What both tell is told by the newer one. */
function joined(
  older: Pick<PhoneChat, 'rows' | 'omitted'>,
  newer: Pick<PhoneChat, 'rows' | 'omitted'>
): Pick<PhoneChat, 'rows' | 'omitted'> {
  const sources = new Set(newer.rows.flatMap(({ sourceIds }) => sourceIds))
  const shown = new Set(newer.rows.map(shownBy))
  const above = older.rows.filter((row) => {
    const shows = shownBy(row)
    return (
      !sources.has(row.id) &&
      !newer.omitted.includes(row.id) &&
      (shows === undefined || !shown.has(shows))
    )
  })
  return {
    rows: [...above, ...newer.rows],
    omitted: [...older.omitted.filter((id) => !sources.has(id)), ...newer.omitted]
  }
}

const opened = ({ messages, presentation }: GatewayThread): PhoneChat => {
  if (!presentation) {
    throw new Error('The gateway sent no presentation.')
  }
  return { messages, rows: presentation.rows, omitted: presentation.omitted }
}

/** The chat with its newest page read again. */
export function refreshed(previous: PhoneChat | null, thread: GatewayThread): PhoneChat {
  const read = opened(thread)
  const ids = new Set(read.messages.map(({ id }) => id))
  const isCommon = ({ id }: Messages[number]): boolean => ids.has(id)
  const messages = previous?.messages ?? []
  // The work of a turn has a row on every page the turn reaches into, so it doesn't say where one starts.
  const first = messages.findIndex((message) => message.fold !== 'work' && isCommon(message))
  const end = first === -1 && messages.some(isCommon) ? messages.length : first
  const above = messages.slice(0, Math.max(end, 0)).filter((message) => !isCommon(message))
  // Without a message in common the phone starts over from this page.
  if (!previous || above.length === 0) {
    return read
  }
  const places = new Map<string, number>()
  messages.forEach((message, place) => {
    for (const id of [message.id, ...updatesOf(message)]) {
      places.set(id, places.get(id) ?? place)
    }
  })
  // A row that no message tells stays with the one above it.
  const below = previous.rows.findIndex(({ sourceIds }) => {
    const told = sourceIds.flatMap((id) => places.get(id) ?? [])
    return told.length > 0 && Math.min(...told) >= end
  })
  const kept = {
    rows: previous.rows.slice(0, below === -1 ? undefined : below),
    omitted: previous.omitted.filter((id) => (places.get(id) ?? end) < end)
  }
  return {
    messages: [...above, ...read.messages],
    ...joined(kept, read)
  }
}

/** The chat with a page above it. */
export function withOlder(chat: PhoneChat, thread: GatewayThread): PhoneChat {
  const older = opened(thread)
  const ids = new Set(chat.messages.map(({ id }) => id))
  return {
    messages: [...older.messages.filter(({ id }) => !ids.has(id)), ...chat.messages],
    ...joined(older, chat)
  }
}

export type PhoneRow = DrawnRow & { work?: string }

/** The rows it draws, and what each row of work says. */
export const onScreen = ({ rows, messages }: PhoneChat): PhoneRow[] => {
  const texts = new Map(messages.map(({ id, kind, text }) => [id, kind === 'work' ? text : '']))
  for (const row of rows) {
    if (row.type === 'row' && 'inline' in row && row.inline.kind === 'work') {
      texts.set(row.id, row.inline.text)
    }
  }
  return drawnRows({ rows }).map((row) => {
    const work = 'row' in row ? texts.get(row.row) : undefined
    return work ? { ...row, work } : row
  })
}
