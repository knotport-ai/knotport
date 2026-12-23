// A bot's chat folds its background updates into one row per item (`updates`, oldest first, the first
// row included; `groupBotStatusRows`), and those about no item into one of their own. The fold keeps
// its first row's slot, so a lone update turns into the fold in place when a second arrives, and its
// open state is keyed by the oldest row it holds (`nativeChatBotFoldKey`), which survives a merge that
// replaces its first row. Anything that isn't an update (the owner's words, the bot's turns and bars,
// receipts, diffs, Needs you cards, failures) ends the fold.
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { mergedRunFailures } from '../../../../../../shared/native-chat/transcript/events/native-chat-event-plan'
import { mailNoticeMessageIds } from '../../../../../../shared/bots/bot-request-card-view'
import {
  botItemNoteHasItem,
  type BotItemNoteItem
} from '../../../../../../shared/bots/bot-item-note'
import { anchorNativeChatTimedRows } from '../../../../../../shared/native-chat/transcript/native-chat-timed-row-anchors'
import {
  nativeChatBotChatRowKind,
  projectBotChatDecisions,
  type NativeChatBotAskedItem
} from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import {
  groupBotStatusRows,
  nativeChatBotRequestOf,
  nativeChatBotUpdateEvents,
  readBotStatusFacts,
  tellsBotWorkerFailed,
  type BotStatusFacts,
  type BotStatusPlace
} from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-groups'
import { nativeChatBotItemNoteClusters } from '../../bot-items/native-chat-bot-item-note-clusters'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slots'

/** What a bot's chat adds to a message slot. */
export type BotChatSlotFields = {
  /** Background updates folded into one row, oldest first, with the slot's message as the first. They
   *  stand for two events or more; a lone update has none. */
  updates?: readonly NativeChatMessage[]
  /** The item `updates` are all about, as the chat last told it. */
  updateItem?: BotItemNoteItem
  /** The updates that are the last about their worker, which say how long it ran. */
  workerEndIds?: ReadonlySet<string>
  /** The row stands alone and is the last about its worker, so it says how long that ran. */
  endsWorker?: true
  /** The items this note asked the owner about, drawn as Needs you cards. */
  needsYou?: readonly NativeChatBotAskedItem[]
  botUpdateKey?: string
}

/** A drawn row with nothing of its own around it (a bar, a diff, a receipt). */
function drawsOnlyItsRow(slot: NativeChatTranscriptSlot): slot is NativeChatMessageSlot {
  return (
    slot.kind === 'message' &&
    slot.drawsMessage &&
    !slot.folded &&
    slot.leaving === undefined &&
    slot.receipt === undefined &&
    slot.status === undefined &&
    slot.turnDiff === undefined &&
    slot.openedPullRequests === undefined &&
    slot.workRun === undefined &&
    slot.itemNotes === undefined &&
    slot.needsYou === undefined
  )
}

/** Where a slot stands among its item's updates, from its row alone. */
function botSlotPlace(slot: NativeChatTranscriptSlot, facts: BotStatusFacts): BotStatusPlace {
  if (!drawsOnlyItsRow(slot)) {
    return { kind: 'boundary' }
  }
  const { message } = slot
  if (nativeChatBotRequestOf(message)?.messageId) {
    return { kind: 'beside' }
  }
  return nativeChatBotChatRowKind(message) === 'update' &&
    !nativeChatBotUpdateEvents(message).some((event) => tellsBotWorkerFailed(event, facts)) &&
    mergedRunFailures(message) === undefined
    ? { kind: 'update', item: facts.itemOf(message) }
    : { kind: 'boundary' }
}

/** The oldest row a member stands for: itself, or the earliest row the Dispatch merge folded into it. */
function oldestId(message: NativeChatMessage): string {
  return message.mergedEvents?.at(-1)?.id ?? message.id
}

export function botUpdateMemberIds(message: NativeChatMessage): string[] {
  return [message.id, ...(message.mergedEvents?.map((event) => event.id) ?? [])]
}

/** What a fold's open state is kept by: its oldest row, which no later arrival or merge replaces. */
export function nativeChatBotFoldKey(updates: readonly NativeChatMessage[]): string {
  return `bot-fold:${oldestId(updates[0]!)}`
}

/** How many rows a fold stands for, the ones the Dispatch merge already folded into its members too. */
export function nativeChatBotFoldCount(updates: readonly NativeChatMessage[]): number {
  return updates.reduce((sum, member) => sum + 1 + (member.mergedEvents?.length ?? 0), 0)
}

function foldSlot(
  members: readonly NativeChatMessageSlot[],
  item: BotItemNoteItem | null,
  facts: BotStatusFacts
): NativeChatMessageSlot {
  const head = members[0]!
  // Under an item's title each event is its own line, so rows merged into one come apart again.
  const updates = members.flatMap(({ message }) =>
    item ? nativeChatBotUpdateEvents(message) : [message]
  )
  return {
    ...head,
    updates,
    workerEndIds: new Set(updates.filter(facts.endsWorker).map((update) => update.id)),
    ...(item ? { updateItem: item } : {}),
    botUpdateKey: oldestId(head.message),
    trailingRun: members.some((member) => member.trailingRun),
    // Folded, it is one line, as its first row was.
    estimatedHeight: head.estimatedHeight
  }
}

/** How drawn slots group: a bot's chat shows its asks as cards and folds its background updates;
 *  elsewhere quiet item notes cluster. */
export function nativeChatGroupedSlots(
  slots: readonly NativeChatTranscriptSlot[],
  input: Pick<
    NativeChatTranscriptSlotsInput,
    | 'botChat'
    | 'messages'
    | 'workers'
    | 'typography'
    | 'foldedRequestMail'
    | 'timedRows'
    | 'unfoldBotUpdates'
    | 'revealedBotItemUid'
  >,
  decisions: ReturnType<typeof projectBotChatDecisions>
): NativeChatTranscriptSlot[] {
  if (!input.botChat) {
    return nativeChatBotItemNoteClusters(slots, input.typography)
  }
  const withQuestions = slots.map((slot) => {
    const needsYou =
      slot.kind === 'message' && slot.drawsMessage ? decisions.get(slot.message.id) : undefined
    return needsYou?.length ? { ...slot, needsYou } : slot
  })
  return nativeChatBotChatFolds(
    withQuestions,
    readBotStatusFacts(input.messages, input.workers ?? []),
    input
  )
}

export function nativeChatBotTimedAnchors(
  messages: readonly NativeChatMessage[],
  timedRows: NativeChatTranscriptSlotsInput['timedRows']
): ReadonlySet<string | null> {
  return new Set(
    timedRows?.length
      ? anchorNativeChatTimedRows(
          messages.flatMap((message) =>
            message.timestamp === null ? [] : [{ id: message.id, at: message.timestamp }]
          ),
          timedRows
        ).map(([, id]) => id)
      : []
  )
}

export function isHiddenBotRequestMail(
  message: NativeChatMessage,
  foldedRequestMail: ReadonlySet<string> | undefined
): boolean {
  const ids = foldedRequestMail?.size ? mailNoticeMessageIds(message.from) : []
  return ids.length > 0 && ids.every((id) => foldedRequestMail?.has(id))
}

/** Which rows a bot's chat leaves to the item page: item notes that neither ask nor tell of an item
 *  added or moved, and asks a newer one replaced. Same length and order as `messages`; a left-out row
 *  draws nothing, though its turn's bar still does. */
export function nativeChatBotChatShownRows<T extends readonly NativeChatMessage[]>(
  messages: T,
  revealedBotItemUid?: string | null,
  decisions = projectBotChatDecisions(messages)
): T | NativeChatMessage[] {
  const revealAnchor =
    revealedBotItemUid &&
    [...decisions.values()].some((group) => group.some((item) => item.uid === revealedBotItemUid))
  const revealedIndex =
    !revealAnchor && revealedBotItemUid
      ? messages.findLastIndex((message) =>
          botItemNoteHasItem(message.botItemNote, revealedBotItemUid)
        )
      : -1
  return messages.map((message, index) =>
    message.botItemNote &&
    !decisions.has(message.id) &&
    index !== revealedIndex &&
    !tellsOfItem(message)
      ? leftOut(message)
      : message
  )
}

function tellsOfItem(message: NativeChatMessage): boolean {
  const kind = nativeChatBotChatRowKind(message)
  return kind === 'update' || kind === 'kept'
}

const leftOutRows = new WeakMap<NativeChatMessage, NativeChatMessage>()

function leftOut(message: NativeChatMessage): NativeChatMessage {
  let row = leftOutRows.get(message)
  if (!row) {
    row = { ...message, blocks: [], botItemNote: undefined }
    leftOutRows.set(message, row)
  }
  return row
}

/** Slots with each item's updates folded into the first of them; a lone update stays plain. */
export function nativeChatBotChatFolds(
  slots: readonly NativeChatTranscriptSlot[],
  facts: BotStatusFacts,
  {
    timedRows,
    foldedRequestMail,
    unfoldBotUpdates,
    revealedBotItemUid
  }: Pick<
    NativeChatTranscriptSlotsInput,
    'timedRows' | 'foldedRequestMail' | 'unfoldBotUpdates' | 'revealedBotItemUid'
  > = {}
): NativeChatTranscriptSlot[] {
  const timedAnchors = nativeChatBotTimedAnchors(
    timedRows?.length
      ? slots.flatMap((slot) => (slot.kind === 'message' ? [slot.message] : []))
      : [],
    timedRows
  )
  const placeOf = (slot: NativeChatTranscriptSlot): BotStatusPlace => {
    const place = botSlotPlace(slot, facts)
    if (place.kind !== 'update' || slot.kind !== 'message') {
      return place
    }
    const { message } = slot
    if (
      timedAnchors.has(message.id) ||
      (revealedBotItemUid && botItemNoteHasItem(message.botItemNote, revealedBotItemUid))
    ) {
      return { kind: 'boundary' }
    }
    // The request card already shows this mail. Keep its position as a boundary, with no row.
    return !unfoldBotUpdates && isHiddenBotRequestMail(message, foldedRequestMail)
      ? { kind: 'gap' }
      : place
  }
  const result: NativeChatTranscriptSlot[] = []
  if (unfoldBotUpdates) {
    for (const slot of slots) {
      result.push(
        slot.kind === 'message' && placeOf(slot).kind === 'update'
          ? { ...slot, botUpdateKey: oldestId(slot.message) }
          : slot
      )
    }
  } else {
    for (const run of groupBotStatusRows(slots, placeOf)) {
      if (run.kind === 'row') {
        result.push(
          run.row.kind === 'message' && facts.endsWorker(run.row.message)
            ? { ...run.row, endsWorker: true }
            : run.row
        )
        continue
      }
      const members = run.rows.filter((slot) => slot.kind === 'message')
      const [sole, ...others] = members
      if (others.length > 0 || (run.item && sole?.message.mergedEvents?.length)) {
        result.push(foldSlot(members, run.item, facts))
      } else if (sole) {
        result.push({
          ...sole,
          botUpdateKey: oldestId(sole.message),
          ...(facts.endsWorker(sole.message) ? { endsWorker: true } : {})
        })
      }
    }
  }
  // A merged lead can keep its own slot for its turn's bar; the virtual list needs one key per row.
  const claimed = new Set(
    result.flatMap((slot) => (slot.kind === 'message' ? [slot.message.id] : []))
  )
  return result.map((slot) => {
    if (slot.kind !== 'message' || !slot.botUpdateKey || slot.botUpdateKey === slot.message.id) {
      return slot
    }
    if (claimed.has(slot.botUpdateKey)) {
      return { ...slot, botUpdateKey: slot.message.id }
    }
    claimed.add(slot.botUpdateKey)
    return slot
  })
}
