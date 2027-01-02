// Chosen turns of a chat, each with all of its own entries and what opened it. Every one of those is
// found by its key, wherever it sits, so nothing between them is read, and one read takes only so much.
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { SqliteRow } from '../../sqlite/sqlite-statement'
import { SEND_ANSWERED_TURN_SQL } from './database/journal-submission-window-indexes'
import { readSend } from './journal-operation-window-sends'
import type { JournalSqlScope } from './journal-sql-scope'
import { JOURNAL_STORED_JSON_BYTES_SQL } from './journal-stored-output'

/** The most one read takes, for all of its turns together: how many entries and sends it looks up, and
 *  the bytes of those it reads, with outputs that are saved beside their entry. */
export const JOURNAL_TURN_ENTRIES_LIMIT = { rows: 1_024, bytes: 4 * 2 ** 20 } as const

export type JournalTurnEntries = {
  /** In the journal's order. */
  items: AgentJournalRenderItem[]
  submissions: AgentJournalSubmission[]
  /** The turns nothing was read of: it is gone, or all of it is more than was left of the limit. */
  unread: string[]
}

const AMONG = 'IN (SELECT value FROM json_each(?))'

/** Takes the session and the epoch, then what `where` asks for. */
const entriesSql = (where: string, index = '') => `SELECT rowid AS place,item_id,opener_item_id,
    message_role,octet_length(payload_json)+CASE WHEN octet_length(output_blob) IS NOT NULL
      THEN COALESCE(${JOURNAL_STORED_JSON_BYTES_SQL},0) ELSE 0 END AS bytes
  FROM journal_items ${index} WHERE session_id=? AND epoch=? AND hidden=0 AND ${where}`

const sendsSql = (
  where: string,
  index: string
) => `SELECT message_id,item_id,ordinal,octet_length(payload_json) AS bytes
  FROM journal_submission_attempts INDEXED BY ${index}
  WHERE session_id=? AND epoch=? AND current=1 AND ${where}`

type Look = (sql: string, asked: string | readonly string[]) => SqliteRow[]

/** Where all that belongs to a turn is saved; null when its record isn't there. */
function findTurn(turnItemId: string, look: Look) {
  const [record] = look(entriesSql('item_id=?'), turnItemId)
  if (!record) {
    return null
  }
  const own = look(entriesSql('turn_item_id=?', 'INDEXED BY journal_items_stop_turn'), turnItemId)
  const opener = record.opener_item_id === null ? [] : [String(record.opener_item_id)]
  const said = own.flatMap((row) => (row.message_role === 'user' ? [String(row.item_id)] : []))
  const sends = [
    ...look(sendsSql(`item_id ${AMONG}`, 'journal_submission_item'), [...opener, ...said]),
    // The agent may have named what opened the turn in its own way: the send it was has that name too.
    ...look(sendsSql(`provider_item_id ${AMONG}`, 'journal_submission_provider_item'), opener),
    ...look(sendsSql(`${SEND_ANSWERED_TURN_SQL}=?`, 'journal_submission_answered_turn'), turnItemId)
  ]
  const opening = look(entriesSql(`item_id ${AMONG}`), [
    ...opener,
    ...sends.map(({ item_id: itemId }) => String(itemId))
  ])
  return {
    entries: new Map([record, ...own, ...opening].map((row) => [Number(row.place), row])),
    sends: new Map(sends.map((row) => [String(row.message_id), row]))
  }
}

const bytesOf = (rows: ReadonlyMap<unknown, SqliteRow>): number =>
  [...rows.values()].reduce((sum, { bytes }) => sum + Number(bytes), 0)

/** Each turn is read whole or not at all. */
export function readJournalDomainTurnEntries(
  scope: JournalSqlScope,
  turnItemIds: readonly string[]
): JournalTurnEntries {
  const entries = new Map<number, SqliteRow>()
  const sends = new Map<string, SqliteRow>()
  const unread: string[] = []
  let { rows, bytes }: { rows: number; bytes: number } = JOURNAL_TURN_ENTRIES_LIMIT
  // One row more than is left tells that there is more, and then none is looked for again.
  const look: Look = (sql, asked) => {
    const found = scope.db
      .prepare(`${sql} LIMIT ?`)
      .all(...scope.prefix, typeof asked === 'string' ? asked : JSON.stringify(asked), rows + 1)
      .map((row) => scope.examined(row))
    rows -= found.length
    return found
  }
  for (const turnItemId of turnItemIds) {
    const turn = findTurn(turnItemId, look)
    const size = turn ? bytesOf(turn.entries) + bytesOf(turn.sends) : 0
    if (!turn || rows < 0 || size > bytes) {
      unread.push(turnItemId)
      continue
    }
    bytes -= size
    turn.entries.forEach((row, place) => entries.set(place, row))
    turn.sends.forEach((row, id) => sends.set(id, row))
  }
  return {
    items: scope.db
      .prepare(`SELECT payload_json FROM json_each(?) AS found
        CROSS JOIN journal_items ON journal_items.rowid=found.value
        ORDER BY sequence,sequence_index,ordinal`)
      .all(JSON.stringify([...entries.keys()]))
      .map((row) => scope.decode<AgentJournalRenderItem>(scope.examined(row).payload_json)),
    submissions: [...sends.values()]
      .toSorted((a, b) => Number(a.ordinal) - Number(b.ordinal))
      .map((row) => readSend(scope, String(row.message_id))),
    unread
  }
}
