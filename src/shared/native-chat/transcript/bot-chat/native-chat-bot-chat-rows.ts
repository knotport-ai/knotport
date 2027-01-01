// What a bot's chat does with each row: item bookkeeping leaves it (the item page keeps it), an item
// the bot asked the owner about draws as its Needs you card, background updates (items an agent added
// or moved, other agents' mail, worker reports and starts, automation runs and notices, terse cards,
// an edited soul or memory taking effect) fold together by item, and the rest (the owner's words, the
// bot's turns, prompts, failures) draws as it always has and ends a fold.
// Mail carries no recipient, so no bot mail counts as addressed to the owner: it all folds.
import type { SharedTaskView } from '../../../bots/shared-task-approval'
import type { NativeChatMessage } from '../../native-chat-types'
import type { BotItemNoteEntry, BotItemNoteView } from '../../../bots/bot-item-note'
import { botAct } from '../../../bots/bot-item-note-acts'
import {
  resolveBotItemOwnerActionFromNote,
  type BotItemOwnerActionKind
} from '../../../bots/bot-item-owner-action'
import {
  nativeChatBotCardOf,
  nativeChatBotMessageCardOf,
  type NativeChatBotCardKind
} from '../../bot-cards/native-chat-bot-card-kind'
import { nativeChatNoticeBlock } from '../notices/native-chat-notice'

export type NativeChatBotChatRowKind = 'hidden' | 'ask' | 'update' | 'kept'

/** Terse cards that report rather than ask: they fold as updates. */
const UPDATE_CARDS: ReadonlySet<NativeChatBotCardKind> = new Set([
  'memoryUpdated',
  'toolAdded',
  'importDone',
  'botRequest',
  'sentSessionRequest'
])

function byItem(entries: readonly BotItemNoteEntry[]): BotItemNoteEntry[][] {
  const items = new Map<string, BotItemNoteEntry[]>()
  for (const entry of entries) {
    const group = items.get(entry.uid)
    if (group) {
      group.push(entry)
    } else {
      items.set(entry.uid, [entry])
    }
  }
  return [...items.values()]
}

export type NativeChatBotAskedItem = {
  uid: string
  ownerId?: string
  number?: number
  title?: string
  question: string
  questionId?: string
  intent?: BotItemOwnerActionKind
}

const askedByNote = new WeakMap<BotItemNoteView, readonly NativeChatBotAskedItem[]>()

/** The items a note says the bot (or another of its chats or agents) asked the owner about, each as
 *  of its last event; the owner's own notes ask nothing. */
export function nativeChatBotNoteAskedItems(
  note: BotItemNoteView
): readonly NativeChatBotAskedItem[] {
  let asked = askedByNote.get(note)
  if (!asked) {
    asked =
      note.by === 'owner'
        ? []
        : byItem(note.entries).flatMap((entries) => {
            const exact = entries.flatMap((entry) => {
              if (entry.event !== 'commented' || !entry.question) {
                return []
              }
              const action = resolveBotItemOwnerActionFromNote({
                explicitIntent: entry.question.intent,
                questionText: entry.question.text,
                fullText: entry.text
              })
              return [
                {
                  uid: entry.uid,
                  questionId: entry.question.id,
                  question: action.detail || entry.question.text,
                  ...(action.intent ? { intent: action.intent } : {})
                }
              ]
            })
            if (exact.length || botAct(entries).act !== 'ask') {
              return exact
            }
            const last = entries.at(-1)!
            const comment = entries.findLast((entry) => entry.event === 'commented')
            const commentText = comment?.event === 'commented' && comment.text ? comment.text : ''
            const action = commentText
              ? resolveBotItemOwnerActionFromNote({ fullText: commentText })
              : { intent: null, detail: '' }
            return [
              {
                uid: last.uid,
                question: action.detail || commentText || last.title,
                ...(action.intent ? { intent: action.intent } : {})
              }
            ]
          })
    askedByNote.set(note, asked)
  }
  return asked
}

/** An item an agent added or moved is an update. A move to Needs you never folds, and the owner's own
 *  changes, comments, links and edits stay on the item page. */
function botItemNoteRowKind(note: BotItemNoteView): NativeChatBotChatRowKind {
  if (nativeChatBotNoteAskedItems(note).length > 0) {
    return 'ask'
  }
  const moves = note.entries.filter((entry) => entry.event === 'made' || entry.event === 'status')
  if (note.by === 'owner' || moves.length === 0) {
    return 'hidden'
  }
  return byItem(moves).some((entries) => entries.at(-1)!.status === 'needs_you') ? 'kept' : 'update'
}

/** What the bot's chat does with `message`, read from the row alone. A failed worker's mail is
 *  told by the chat's workers, which the fold reads itself. */
export function nativeChatBotChatRowKind(message: NativeChatMessage): NativeChatBotChatRowKind {
  const note = message.botItemNote
  if (note) {
    return botItemNoteRowKind(note)
  }
  if (message.queued || message.automationRunNotStarted) {
    return 'kept'
  }
  if (message.role === 'user') {
    if (message.from?.senders.some((sender) => sender.toConversation)) {
      return 'kept'
    }
    // Another agent's mail or Task, or an automation's run; never a person's words.
    return message.from !== undefined || message.automationRun !== undefined ? 'update' : 'kept'
  }
  if (message.agentStart || message.automationSaved || message.waitEnded) {
    return 'update'
  }
  const card = nativeChatBotMessageCardOf(message)
  if (card) {
    return UPDATE_CARDS.has(card.kind) ? 'update' : 'kept'
  }
  if (message.role !== 'system') {
    return 'kept'
  }
  const notice = nativeChatNoticeBlock(message.blocks)
  if (!notice || notice.failure) {
    return 'kept'
  }
  const noticeCard = nativeChatBotCardOf(notice)
  if (noticeCard) {
    // A request that never went out is a failure, which stays on its own row.
    const notSent =
      noticeCard.kind === 'botRequest' &&
      (!noticeCard.value.messageId || noticeCard.value.refusal !== undefined)
    return UPDATE_CARDS.has(noticeCard.kind) && !notSent ? 'update' : 'kept'
  }
  if (notice.botContext) {
    return 'update'
  }
  // A run that couldn't finish is a failure, which stays on its own row.
  return notice.automationResult?.outcome === 'finished' ? 'update' : 'kept'
}

/** One transcript belongs to a single host. Only verified local handoffs can
 *  translate a mirror into an origin. A reference does not transfer ownership. */
export type BotDecisionScope = {
  hostId: string
  botId: string
  views: readonly BotDecisionHandoff[]
}

type BotDecisionOrigin = Pick<SharedTaskView['origin'], 'botId' | 'uid' | 'number' | 'title'>

/** What a handoff tells of an ask: the item it was handed over to, and the one that really asks. */
export type BotDecisionHandoff = {
  kind: SharedTaskView['kind']
  mirror: Pick<SharedTaskView['mirror'], 'botId' | 'uid'>
  origin: BotDecisionOrigin
  question?: Pick<NonNullable<SharedTaskView['question']>, 'eventId'>
}

/** The item that really asks what `asked` says, by the bot and item its note names. */
export function botDecisionOrigins(
  scope: BotDecisionScope | undefined
): (
  owner: string | undefined,
  asked: Pick<NativeChatBotAskedItem, 'uid' | 'questionId'>
) => BotDecisionOrigin | undefined {
  const mirrors = new Map<string, BotDecisionOrigin>()
  if (scope?.hostId === 'local') {
    for (const view of scope.views) {
      if (view.kind === 'handoff' && view.mirror.uid && view.origin.uid && view.question) {
        mirrors.set(
          JSON.stringify([view.mirror.botId, view.mirror.uid, view.question.eventId]),
          view.origin
        )
      }
    }
  }
  return (owner, { uid, questionId }) => mirrors.get(JSON.stringify([owner, uid, questionId]))
}

export function projectBotChatDecisions(
  messages: readonly NativeChatMessage[],
  scope?: BotDecisionScope
): Map<string, NativeChatBotAskedItem[]> {
  const originOf = botDecisionOrigins(scope)
  const anchors = new Map<string, { row: string; item: NativeChatBotAskedItem }>()
  for (const message of messages) {
    const note = message.botItemNote
    if (!note) {
      continue
    }
    const owner = note.owner?.botId ?? scope?.botId
    for (const asked of nativeChatBotNoteAskedItems(note)) {
      const origin = originOf(owner, asked)
      const ownerId = origin?.botId ?? owner
      const uid = origin?.uid ?? asked.uid
      const key = JSON.stringify([scope?.hostId, ownerId, uid])
      const prior = anchors.get(key)?.item
      // An older replay cannot displace a newer canonical question.
      if (
        prior?.questionId &&
        asked.questionId &&
        (prior.questionId === asked.questionId ||
          Number(prior.questionId.slice(1)) > Number(asked.questionId.slice(1)))
      ) {
        continue
      }
      const source = origin ?? note.entries.find((entry) => entry.uid === asked.uid)
      anchors.set(key, {
        row: message.id,
        item: { ...asked, uid, ownerId, number: source?.number, title: source?.title }
      })
    }
  }
  const result = new Map<string, NativeChatBotAskedItem[]>()
  for (const { row, item } of anchors.values()) {
    const group = result.get(row)
    if (group) {
      group.push(item)
    } else {
      result.set(row, [item])
    }
  }
  return result
}
