// The page of a bot's chat in the order the desktop chat draws it, for a phone that asks: its background
// updates one by one as they came, asks the owner answered in full, and everything else as `messages`
// has it. What folds, what stays in sight and what goes is decided here from what the chat recorded.
import { agentJournalItemSubagentId } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { answeredAskText } from '../../../shared/bots/bot-decision-text'
import { rowDrawsNothing } from '../../../shared/bots/bot-item-note-runs'
import { visibleBotText } from '../../../shared/bots/bot-visible-text'
import {
  GATEWAY_PRESENTATION_LIMIT,
  GATEWAY_PRESENTATION_MAX_ROWS,
  GATEWAY_PRESENTATION_VERSION
} from '../../../shared/gateway/gateway-network-v1'
import type { NativeChatMessage } from '../../../shared/native-chat/native-chat-types'
import { nativeChatFoldsWithUpdates } from '../../../shared/native-chat/transcript/bot-chat/native-chat-background-updates'
import {
  nativeChatBotChatRowKind,
  nativeChatBotNoteAskedItems
} from '../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import { foldAutomationRunCards } from '../../../shared/native-chat/transcript/native-chat-transcript-projection'
import {
  gatewayRowAsksOwner,
  type GatewayAnsweredAsk,
  type GatewayAskSource,
  type GatewayPageAsks
} from './gateway-answered-asks'
import { gatewayRowsByEntry, type GatewayPageCards } from './gateway-page-cards'
import type { GatewayWorkerRows } from './gateway-page-workers'
import type { GatewayPresentation, GatewayPresentationRow } from './gateway-presentation-types'
import { gatewayPresentedUpdate } from './gateway-presented-update'
import type { GatewayThreadMessage, GatewayVisibleThread } from './gateway-visible-thread'

export type GatewayPresentedPage = {
  items: readonly AgentJournalRenderItem[]
  cards: GatewayPageCards
  visible: GatewayVisibleThread
  asks: GatewayPageAsks
  /** The turn records of its silent turns. */
  silentTurns: ReadonlySet<string>
} & GatewayWorkerRows

type Placed = { rows: GatewayPresentationRow[]; omitted: string[] }
type Row = GatewayThreadMessage

/** What a page leaves to its item's own page is changes only, never one that waits on the owner. */
const staysInSight = (row: Row): boolean =>
  row.kind !== 'item_status' || row.itemStatus === 'needs_you'

class PageRows {
  private readonly progress = new Map<string, string[]>()

  constructor(private readonly page: GatewayPresentedPage) {
    for (const [reply, turn] of page.visible.progressOf) {
      this.progress.set(turn, [...(this.progress.get(turn) ?? []), reply])
    }
  }

  /** The rows as `messages` has them, less the work of silent turns. A helper's words don't keep such a
   *  turn, but the phone may have them in its work row alone: that one stays. */
  drawn(own: readonly Row[]): Placed {
    const rows: GatewayPresentationRow[] = []
    const omitted: string[] = []
    for (const { id, kind } of own) {
      const progress = this.progress.get(id) ?? []
      if (kind === 'work' && progress.length === 0 && this.page.silentTurns.has(id)) {
        omitted.push(id)
      } else {
        rows.push({ id, type: 'row', sourceIds: [id, ...progress], ref: id })
      }
    }
    return { rows, omitted }
  }

  /** What an entry's note or card is, beside the phone's own rows of it. */
  card(message: NativeChatMessage, own: readonly Row[]): Placed {
    if (message.botItemNote) {
      const asked = nativeChatBotNoteAskedItems(message.botItemNote)
      if (asked.length > 0) {
        return this.ask(message, own)
      }
      if (nativeChatBotChatRowKind(message) === 'hidden') {
        return this.inSight(own)
      }
    }
    const folds =
      !this.page.unsure.has(message.id) &&
      nativeChatFoldsWithUpdates(message, true, () => this.page.facts)
    // Only an item's changes and a run's instructions are told again by an update.
    const told = own.every(({ kind }) => kind === 'item_status' || kind === 'human_comment')
    const item = this.page.facts.itemOf(message)
    const update = told ? gatewayPresentedUpdate(message, this.page.facts, item) : null
    if (!update || (!folds && own.length > 0)) {
      return this.drawn(own)
    }
    const sourceIds = own.length > 0 ? own.map(({ id }) => id) : [message.id]
    const about = item
      ? {
          itemUID: item.uid,
          itemNumber: item.number,
          itemTitle: visibleBotText(item.title),
          itemStatus: item.status
        }
      : {}
    const place = { id: sourceIds[0]!, sourceIds }
    if (folds) {
      return { rows: [{ ...place, type: 'update', ...about, update }], omitted: [] }
    }
    // As a group of one, which a phone that draws `messages` already knows.
    const inline: Row = {
      id: `updates:${update.id}`,
      role: 'assistant',
      kind: 'update_group',
      fold: 'item',
      at: update.at,
      text: update.text,
      ...about,
      updates: [update]
    }
    return { rows: [{ ...place, type: 'row', inline }], omitted: [] }
  }

  /** The rows of an entry that draws nothing of its own. */
  inSight(own: readonly Row[]): Placed {
    const { rows, omitted } = this.drawn(own.filter(staysInSight))
    const changes = own.filter((row) => !staysInSight(row))
    return { rows, omitted: [...omitted, ...changes.map(({ id }) => id)] }
  }

  /** Work `messages` leaves out as it has no words. Only a silent turn's is sure to have left nothing. */
  wordless(work: Row): GatewayPresentationRow[] {
    return this.page.silentTurns.has(work.id)
      ? []
      : [{ id: work.id, type: 'row', sourceIds: [work.id], inline: work }]
  }

  private ask(message: NativeChatMessage, own: readonly Row[]): Placed {
    const sources = this.page.asks.get(message.id)
    const sourceOf = (row: Row): GatewayAskSource | undefined =>
      row.itemUID === undefined ? undefined : sources?.get(row.itemUID)
    // A newer ask of the same item stands further down.
    const replaced = own.filter((row) => sourceOf(row)?.state === 'replaced').map(({ id }) => id)
    const left = own.filter(({ id }) => !replaced.includes(id))
    const asking = left.filter((row) => sourceOf(row) !== undefined)
    const asks = new Map<string, GatewayAnsweredAsk>()
    for (const row of asking) {
      const source = sourceOf(row)
      if (source?.state === 'answered') {
        asks.set(JSON.stringify([source.ask.ownerId, source.ask.uid]), source.ask)
      }
    }
    if (asking.length === 0 || gatewayRowAsksOwner(this.page.asks, message.id)) {
      const { rows, omitted } = this.drawn(left)
      return { rows, omitted: [...omitted, ...replaced] }
    }
    const rest = this.drawn(left.filter((row) => !asking.includes(row)))
    const sourceIds = asking.map(({ id }) => id)
    return {
      rows: [
        {
          id: sourceIds[0]!,
          type: 'answered',
          sourceIds,
          at: message.timestamp ?? 0,
          asks: [...asks.values()].map((ask) => ({
            ownerBotId: ask.ownerId,
            uid: ask.uid,
            questionId: ask.questionId,
            question: visibleBotText(answeredAskText(ask)) || `#${ask.number ?? ''}`,
            ...(ask.number === undefined ? {} : { number: ask.number })
          }))
        },
        ...rest.rows
      ],
      omitted: [...rest.omitted, ...replaced]
    }
  }
}

/** Undefined when it can't be sent whole: the phone then draws `messages` as it did before. */
export function gatewayPresentation(page: GatewayPresentedPage): GatewayPresentation | undefined {
  const { items, cards, visible } = page
  const places = new PageRows(page)
  // A run's own row says what the older cards beside it would say again.
  const shown = new Map(
    foldAutomationRunCards([...cards.shown]).map((message) => [message.id, message])
  )
  const rowsByEntry = gatewayRowsByEntry(visible.rows, items)
  const wordless = new Map(visible.leftOutWork)
  const entries = new Set<string>(items.map(({ itemId }) => itemId))
  const placed = [
    places.drawn(rowsByEntry.get('') ?? []),
    ...items.map((item): Placed => {
      const own = rowsByEntry.get(item.itemId) ?? []
      const message = agentJournalItemSubagentId(item) === null ? shown.get(item.itemId) : undefined
      const { rows, omitted } =
        !message || rowDrawsNothing(message) ? places.inSight(own) : places.card(message, own)
      // A turn whose record is above the page stands at the first of its entries.
      const turn = item.turnScope?.kind === 'turn' ? item.turnScope.turnItemId : item.itemId
      const workId = wordless.has(turn) && !entries.has(turn) ? turn : item.itemId
      const work = wordless.get(workId)
      wordless.delete(workId)
      return { rows: [...(work ? places.wordless(work) : []), ...rows], omitted }
    })
  ]
  const presentation: GatewayPresentation = {
    version: GATEWAY_PRESENTATION_VERSION,
    rows: placed.flatMap(({ rows }) => rows),
    omitted: placed.flatMap(({ omitted }) => omitted)
  }
  return presentation.rows.length <= GATEWAY_PRESENTATION_MAX_ROWS &&
    JSON.stringify(presentation).length <= GATEWAY_PRESENTATION_LIMIT
    ? presentation
    : undefined
}
