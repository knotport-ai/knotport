// What the folded background updates of a chat are known by (`native-chat-update-strips` groups them),
// and which rows a bot's chat leaves to the item page.
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { mailNoticeMessageIds } from '../../../../../../shared/bots/bot-request-card-view'
import { botItemNoteHasItem } from '../../../../../../shared/bots/bot-item-note'
import { anchorNativeChatTimedRows } from '../../../../../../shared/native-chat/transcript/native-chat-timed-row-anchors'
import {
  nativeChatBotChatRowKind,
  projectBotChatDecisions,
  type NativeChatBotAskedItem
} from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'

/** What folded updates and a bot's asks add to a message slot. */
export type BotChatSlotFields = {
  /** Background updates folded into one row, oldest first, with the slot's message as the first. They
   *  stand for two events or more; a lone update has none. */
  updates?: readonly NativeChatMessage[]
  /** The updates that are the last about their worker, which say how long it ran. */
  workerEndIds?: ReadonlySet<string>
  /** The row stands alone and is the last about its worker, so it says how long that ran. */
  endsWorker?: true
  /** The items this note asked the owner about and still waits on, drawn as Needs you cards. */
  needsYou?: readonly NativeChatBotAskedItem[]
  /** What the row is known by, and a fold's open state is kept by, whatever joins it later. */
  botUpdateKey?: string
  /** The keys of the folds this one took in: it is open while the reader has any of them open. */
  mergedFoldKeys?: readonly string[]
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
