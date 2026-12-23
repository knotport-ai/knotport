// The background updates of a bot's chat as a phone draws them: one row per item, holding what
// happened to it, in place of a card for every change. The grouping is the desktop chat's own.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { foldBotItemNotes, rowDrawsNothing } from '../../../shared/bots/bot-item-note-runs'
import type { NativeChatMessage } from '../../../shared/native-chat/native-chat-types'
import {
  nativeChatBotChatRowKind,
  type NativeChatBotChatRowKind
} from '../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import {
  groupBotStatusRows,
  nativeChatBotRequestOf,
  readBotStatusFacts,
  tellsBotWorkerFailed,
  type BotStatusFacts,
  type BotStatusPlace
} from '../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-groups'
import { nativeChatNoticeBlock } from '../../../shared/native-chat/transcript/notices/native-chat-notice'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import { projectStructuredKnotportCardItem } from '../../../shared/structured-automation-saved-projection'
import type { GatewayThreadMessage } from './gateway-visible-thread'
import { gatewayStatusGroupRow } from './gateway-status-group-row'

type StatusRow = {
  message: NativeChatMessage | null
  kind: NativeChatBotChatRowKind
  /** What the phone's rows already hold for the same journal entry. */
  rows: readonly GatewayThreadMessage[]
}

/** A row that stays in sight with an update of its own: a request, a failed worker or automation run. */
function standsAlone({ message, kind, rows }: StatusRow, facts: BotStatusFacts): boolean {
  return (
    message !== null &&
    rows.length === 0 &&
    (nativeChatBotRequestOf(message) !== null ||
      tellsFailedRun(message) ||
      (kind === 'update' && tellsBotWorkerFailed(message, facts)))
  )
}

function tellsFailedRun(message: NativeChatMessage): boolean {
  const result = nativeChatNoticeBlock(message.blocks)?.automationResult
  return result !== undefined && result.outcome !== 'finished'
}

function placeOf(row: StatusRow, facts: BotStatusFacts): BotStatusPlace {
  const { message, kind } = row
  if (message && standsAlone(row, facts)) {
    return nativeChatBotRequestOf(message)?.messageId ? { kind: 'beside' } : { kind: 'boundary' }
  }
  return message && kind === 'update' && isQuiet(row)
    ? { kind: 'update', item: facts.itemOf(message) }
    : { kind: 'boundary' }
}

/** Whether all a phone holds for the entry is item changes, none of them asking for the owner. */
function isQuiet({ rows }: StatusRow): boolean {
  return rows.every((row) => row.kind === 'item_status' && row.itemStatus !== 'needs_you')
}

/** Whether a page holds a worker's row, whose state only the chat's workers tell. */
export function tellsOfWorkers(items: readonly AgentJournalRenderItem[]): boolean {
  return items.some(
    ({ body }) =>
      body.kind === 'agent-start' || (body.kind === 'message' && body.from !== undefined)
  )
}

/** `rows` with each item's updates as one `update_group` row where the first of them stands. The
 *  `item_status` rows stay for phones that draw those, marked `grouped` for the ones that needn't. */
export function withGatewayStatusGroups(
  rows: readonly GatewayThreadMessage[],
  items: readonly AgentJournalRenderItem[],
  workers: readonly OrchestrationSessionWorker[]
): GatewayThreadMessage[] {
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
  // Item mail is the note again, and a link next to its worker's start joins it.
  const shown = foldBotItemNotes(
    messages,
    projected.map(({ turn }) => turn),
    false
  )
  const facts = readBotStatusFacts(messages, workers)
  const messageById = new Map(shown.map((message) => [message.id, message]))
  const noteOf = new Map<string, string>(
    items.flatMap(({ itemId, body }) =>
      body.kind === 'bot-item-note'
        ? body.entries.map((entry) => [`${itemId}:${entry.uid}`, itemId] as const)
        : []
    )
  )
  const itemIds = new Set<string>(items.map(({ itemId }) => itemId))
  const rowsByItem = new Map<string, GatewayThreadMessage[]>()
  // A row for an entry above the page (its latest turn) goes right after the one before it.
  let previous = ''
  for (const row of rows) {
    const own = noteOf.get(row.id) ?? (itemIds.has(row.id) ? row.id : previous)
    previous = own
    rowsByItem.set(own, [...(rowsByItem.get(own) ?? []), row])
  }
  const entries = [
    ...(rowsByItem.get('') ?? []).map((row): StatusRow => ({
      message: null,
      kind: 'kept',
      rows: [row]
    })),
    ...items.flatMap(({ itemId }): StatusRow[] => {
      const own = rowsByItem.get(itemId) ?? []
      const message = messageById.get(itemId)
      if (!message || rowDrawsNothing(message)) {
        return own.length > 0 ? [{ message: null, kind: 'hidden', rows: own }] : []
      }
      const kind = nativeChatBotChatRowKind(message)
      // Tool work, folded progress and notices no phone draws end nothing.
      const tells =
        kind === 'update' || nativeChatBotRequestOf(message) !== null || tellsFailedRun(message)
      return own.length > 0 || tells ? [{ message, kind, rows: own }] : []
    })
  ]
  // Item bookkeeping, which the desktop chat leaves to the item's page, ends no group either.
  const isBookkeeping = (row: StatusRow): boolean => row.kind === 'hidden' && isQuiet(row)
  const groups = new Map<StatusRow, GatewayThreadMessage[]>()
  const told = new Set<StatusRow>()
  for (const run of groupBotStatusRows(
    entries.filter((row) => !isBookkeeping(row)),
    (row) => placeOf(row, facts)
  )) {
    const members = run.kind === 'updates' ? run.rows : [run.row]
    const [first] = members
    if (!first || (run.kind === 'row' && !standsAlone(first, facts))) {
      continue
    }
    const item =
      run.kind === 'updates' ? run.item : first.message ? facts.itemOf(first.message) : null
    groups.set(
      first,
      gatewayStatusGroupRow(
        members.flatMap(({ message }) => message ?? []),
        item,
        facts
      )
    )
    for (const member of members) {
      told.add(member)
    }
  }
  return entries.flatMap((entry) => [
    ...(groups.get(entry) ?? []),
    ...(told.has(entry) || isBookkeeping(entry)
      ? entry.rows.map((row) => ({ ...row, grouped: true as const }))
      : entry.rows)
  ])
}
