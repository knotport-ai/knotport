// An ask the owner answered in full stops being a card: it draws as one quiet line that folds with the
// updates around it. That takes proof from its item (`use-native-chat-ask-answered`), so one with a
// question still open, skipped or not read yet, or that ended without an answer, stays the card it was.
import { shallow } from 'zustand/shallow'
import { decisionText } from '@/components/bots/items/bot-decision-text'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type {
  NativeChatAskCheck,
  NativeChatLoadedAsks
} from '../../bot-items/use-native-chat-ask-answered'
import {
  nativeChatBotNoteAskedItems,
  type NativeChatBotAskedItem
} from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'

export type NativeChatDecisions = ReadonlyMap<string, readonly NativeChatBotAskedItem[]>

const NO_ASKS: NativeChatLoadedAsks = { loaded: [], unverified: [] }

type SettledAsks = {
  rows: readonly NativeChatMessage[]
  /** The asks still drawn as cards. */
  pending: NativeChatDecisions
  asks: NativeChatLoadedAsks
}

const itemKey = (ownerId: string | undefined, uid: string): string =>
  JSON.stringify([ownerId ?? null, uid])

/** Items the chat's notes say no longer wait on the owner, each with the last row that says so. That is
 *  only news: a note can't tell an answer in full from one sent on with a question skipped. Notes name
 *  an item by the bot that owns it, since two bots can use the same item id. */
function movedOnInChat(
  messages: readonly NativeChatMessage[],
  botId: string | undefined
): ReadonlyMap<string, string> {
  const moved = new Map<string, string>()
  for (const { id, botItemNote: note } of messages) {
    if (!note) {
      continue
    }
    const owner = note.owner?.botId ?? botId
    for (const entry of note.entries) {
      const key = itemKey(owner, entry.uid)
      if (entry.event === 'status' && (entry.to === 'needs_you' || entry.cause === 'dismissed')) {
        moved.delete(key)
      } else if (
        entry.event === 'status' ||
        // An answer to a question left open says so in words alone once the item has moved.
        (entry.event === 'commented' && note.by === 'owner' && moved.has(key))
      ) {
        moved.set(key, id)
      }
    }
    for (const asked of nativeChatBotNoteAskedItems(note)) {
      moved.delete(itemKey(owner, asked.uid))
    }
  }
  return moved
}

/** The item as its note names it: one handed over from another bot goes there by that note's own. */
function notedKey(
  message: NativeChatMessage,
  item: NativeChatBotAskedItem,
  botId: string | undefined
): string | undefined {
  const note = message.botItemNote
  const noted =
    note &&
    nativeChatBotNoteAskedItems(note).find(({ questionId }) => questionId === item.questionId)
  return noted && itemKey(note.owner?.botId ?? botId, noted.uid)
}

const answeredRows = new WeakMap<NativeChatMessage, NativeChatMessage>()

/** Kept per row, so rebuilding unchanged history keeps the line's identity. */
function answeredRow(
  message: NativeChatMessage,
  items: readonly NativeChatBotAskedItem[]
): NativeChatMessage {
  const answeredAsks = items.map(({ uid, ownerId, question, title }) => ({
    uid,
    ownerId,
    question: decisionText(question).replace(/\s+/g, ' ') || title || ''
  }))
  const last = answeredRows.get(message)
  if (
    last?.answeredAsks?.length === answeredAsks.length &&
    last.answeredAsks.every((ask, index) => shallow(ask, answeredAsks[index]))
  ) {
    return last
  }
  const row = { ...message, answeredAsks }
  answeredRows.set(message, row)
  return row
}

/** Splits a bot chat's decisions: the rows whose asks are all known to be answered in full
 *  (`askAnswered`) come back in `rows` as answered lines; the rest still draw as cards.
 *  `messages`: every row the chat holds; `rows`: the rows it draws from, in the same order. */
export function settleNativeChatAnsweredAsks(
  messages: readonly NativeChatMessage[],
  rows: readonly NativeChatMessage[],
  decisions: NativeChatDecisions,
  askAnswered: ((item: NativeChatBotAskedItem) => boolean) | undefined,
  botId?: string
): SettledAsks {
  if (decisions.size === 0) {
    return { rows, pending: decisions, asks: NO_ASKS }
  }
  const moved = movedOnInChat(messages, botId)
  const unverified: NativeChatAskCheck[] = []
  const pending = new Map(decisions)
  const settled = rows.map((message) => {
    const items = decisions.get(message.id)
    if (!items) {
      return message
    }
    const open = items.filter((item) => askAnswered?.(item) !== true)
    if (open.length === 0) {
      pending.delete(message.id)
      return answeredRow(message, items)
    }
    for (const item of open) {
      const noted = notedKey(message, item, botId)
      const since =
        moved.get(itemKey(item.ownerId ?? botId, item.uid)) ??
        (noted === undefined ? undefined : moved.get(noted))
      if (item.questionId !== undefined && since !== undefined) {
        unverified.push({
          uid: item.uid,
          ownerId: item.ownerId,
          questionId: item.questionId,
          since
        })
      }
    }
    return message
  })
  return {
    rows: pending.size === decisions.size ? rows : settled,
    pending,
    asks: { loaded: [...decisions.values()].flat(), unverified: unverified.toReversed() }
  }
}
