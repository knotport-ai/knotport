// A page of a bot's chat beside the rows a phone gets of it: what each entry is to the desktop chat, and
// which of the phone's rows tell it.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { foldBotItemNotes } from '../../../shared/bots/bot-item-note-runs'
import type { NativeChatMessage } from '../../../shared/native-chat/native-chat-types'
import { projectStructuredKnotportCardItem } from '../../../shared/structured-automation-saved-projection'
import type { GatewayThreadMessage } from './gateway-visible-thread'

export type GatewayPageCards = {
  /** Every entry that is a message or a card. */
  messages: readonly NativeChatMessage[]
  /** The same, as they draw: item mail is the note again, and a link next to its worker's start joins it. */
  shown: readonly NativeChatMessage[]
  /** The entries that were cut to fit, which don't say all they did. */
  cut: ReadonlySet<string>
}

/** Whether a part of it was left out: the host marks where it cut, whatever is still there. */
function holdsCut(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (('truncated' in value && value.truncated === true) || Object.values(value).some(holdsCut))
  )
}

export const gatewayEntryIsCut = ({ shortened, body }: AgentJournalRenderItem): boolean =>
  shortened === true || holdsCut(body)

export function gatewayPageCards(items: readonly AgentJournalRenderItem[]): GatewayPageCards {
  const projected = items.flatMap((item) => {
    const message = projectStructuredKnotportCardItem(item)
    return message
      ? [
          {
            message,
            turn: item.turnScope?.kind === 'turn' ? item.turnScope.turnItemId : undefined
          }
        ]
      : []
  })
  const messages = projected.map(({ message }) => message)
  return {
    messages,
    cut: new Set(items.filter(gatewayEntryIsCut).map(({ itemId }) => itemId)),
    shown: foldBotItemNotes(
      messages,
      projected.map(({ turn }) => turn),
      false
    )
  }
}

/** The phone's rows by the entry each tells. One for an entry above the page (its latest turn) goes
 *  with the entry before it, or under '' when there is none. */
export function gatewayRowsByEntry(
  rows: readonly GatewayThreadMessage[],
  items: readonly AgentJournalRenderItem[]
): ReadonlyMap<string, readonly GatewayThreadMessage[]> {
  const noteOf = new Map<string, string>(
    items.flatMap(({ itemId, body }) =>
      body.kind === 'bot-item-note'
        ? body.entries.map((entry) => [`${itemId}:${entry.uid}`, itemId] as const)
        : []
    )
  )
  const itemIds = new Set<string>(items.map(({ itemId }) => itemId))
  const rowsByEntry = new Map<string, GatewayThreadMessage[]>()
  let previous = ''
  for (const row of rows) {
    const own = noteOf.get(row.id) ?? (itemIds.has(row.id) ? row.id : previous)
    previous = own
    rowsByEntry.set(own, [...(rowsByEntry.get(own) ?? []), row])
  }
  return rowsByEntry
}
