// How a bot's chat groups its background updates by the item they are about, so parallel workers never
// interleave: each item takes one group per stretch of the chat, at its first update's place, and
// updates that name no item share one. The desktop's rows and the phone's gateway both group here.
import type { AgentMessageSource } from '../../../agent-session/journal/agent-session-message-source'
import { agentMessageSessionWorker } from '../../../agent-session/view/messages/agent-message-dispatch'
import type { BotItemNoteItem } from '../../../bots/bot-item-note'
import { itemUidOfRequest } from '../../../bots/bot-item-note-runs'
import type { BotRequestCard } from '../../../bots/bot-request-card'
import type { OrchestrationSessionWorker } from '../../../orchestration-session-workers'
import { nativeChatBotCardOf } from '../../bot-cards/native-chat-bot-card-kind'
import type { NativeChatMessage } from '../../native-chat-types'
import { nativeChatNoticeBlock } from '../notices/native-chat-notice'

const DISPATCH_REF = 'dispatch:'

/** What a chat's rows say together: each item as last told, and which worker each row is about. */
export type BotStatusFacts = {
  /** The item a row is about as the chat last told it, or null for none or several. */
  itemOf: (message: NativeChatMessage) => BotItemNoteItem | null
  dispatchOf: (message: NativeChatMessage) => string | undefined
  workerOf: (message: NativeChatMessage) => OrchestrationSessionWorker | undefined
  /** Whether the row is the last one about its worker, which tells how that worker ended. */
  endsWorker: (message: NativeChatMessage) => boolean
}

/** The addresses a sender can be known by, its chat session outliving a mailbox. */
function partyKeys(from: AgentMessageSource | undefined): string[] {
  return (from?.senders ?? []).flatMap(({ party }) => [
    `address:${party.address}`,
    ...(party.knotportSessionId ? [`session:${party.knotportSessionId}`] : [])
  ])
}

/** `messages`: every row the chat holds, item notes included, before any is folded or left out. */
export function readBotStatusFacts(
  messages: readonly NativeChatMessage[],
  workers: readonly OrchestrationSessionWorker[]
): BotStatusFacts {
  const items = new Map<string, BotItemNoteItem>()
  const itemsByDispatch = new Map<string, Set<string>>()
  const startedAs = new Map<string, string>()
  const dispatchByRow = new Map<string, string>()
  const lastRowByDispatch = new Map<string, string>()
  const link = (dispatchId: string, uid: string): void => {
    const uids = itemsByDispatch.get(dispatchId)
    if (uids) {
      uids.add(uid)
    } else {
      itemsByDispatch.set(dispatchId, new Set([uid]))
    }
  }
  for (const message of messages) {
    for (const entry of message.botItemNote?.entries ?? []) {
      items.set(entry.uid, entry)
      if (entry.event === 'linked') {
        for (const ref of entry.refs) {
          if (ref.startsWith(DISPATCH_REF)) {
            link(ref.slice(DISPATCH_REF.length), entry.uid)
          }
        }
      }
    }
    if (!message.from) {
      continue
    }
    const keys = partyKeys(message.from)
    // Without the roster (another host's, or an older one), a worker is known by the address it started with.
    const known = new Set(keys.map((key) => startedAs.get(key)).filter((id) => id !== undefined))
    const dispatchId =
      message.agentStartDispatchId ??
      agentMessageSessionWorker(message, workers)?.dispatchId ??
      (known.size === 1 ? [...known][0] : undefined)
    if (dispatchId === undefined) {
      continue
    }
    dispatchByRow.set(message.id, dispatchId)
    lastRowByDispatch.set(dispatchId, message.id)
    if (message.agentStart) {
      for (const key of keys) {
        startedAs.set(key, dispatchId)
      }
      for (const item of message.agentStartItems ?? []) {
        if (!items.has(item.uid)) {
          items.set(item.uid, item)
        }
        link(dispatchId, item.uid)
      }
    }
  }
  const byDispatch = new Map(workers.map((worker) => [worker.dispatchId, worker]))
  const dispatchOf = (message: NativeChatMessage): string | undefined =>
    dispatchByRow.get(message.id)
  const only = (uids: Iterable<string>): BotItemNoteItem | null => {
    const [uid, another] = new Set(uids)
    return uid === undefined || another !== undefined ? null : (items.get(uid) ?? null)
  }
  return {
    itemOf: (message) => {
      if (message.botItemNote) {
        return only(message.botItemNote.entries.map((entry) => entry.uid))
      }
      const request = nativeChatBotRequestOf(message)
      if (request) {
        return only([itemUidOfRequest(request.messageId ?? null)].filter((uid) => uid !== null))
      }
      return only(itemsByDispatch.get(dispatchOf(message) ?? '') ?? [])
    },
    dispatchOf,
    workerOf: (message) => byDispatch.get(dispatchOf(message) ?? ''),
    endsWorker: (message) => {
      const dispatchId = dispatchOf(message)
      return dispatchId !== undefined && lastRowByDispatch.get(dispatchId) === message.id
    }
  }
}

/** The request another bot was sent, or refused, that this row stands for. */
export function nativeChatBotRequestOf(message: NativeChatMessage): BotRequestCard | null {
  const notice = message.role === 'system' ? nativeChatNoticeBlock(message.blocks) : undefined
  const card = notice ? nativeChatBotCardOf(notice) : null
  return card?.kind === 'botRequest' ? card.value : null
}

/** The row that tells a worker failed stays in sight; what that worker said before it can fold. */
export function tellsBotWorkerFailed(message: NativeChatMessage, facts: BotStatusFacts): boolean {
  return facts.workerOf(message)?.state === 'failed' && facts.endsWorker(message)
}

/** The rows a row stands for, oldest first: the ones the Dispatch merge put in it, then itself. */
export function nativeChatBotUpdateEvents(message: NativeChatMessage): NativeChatMessage[] {
  if (!message.mergedEvents?.length) {
    return [message]
  }
  let own = withoutMerged.get(message)
  if (!own) {
    own = { ...message, mergedEvents: undefined }
    withoutMerged.set(message, own)
  }
  return [...message.mergedEvents.toReversed(), own]
}

const withoutMerged = new WeakMap<NativeChatMessage, NativeChatMessage>()

export type BotStatusPlace =
  /** Joins its item's group, or the shared one for updates about no item. */
  | { kind: 'update'; item: BotItemNoteItem | null }
  /** Keeps its own row, such as a request to another bot; items' groups go on past it. */
  | { kind: 'beside' }
  /** Keeps its own row and ends every group: a person's words, the bot's answer, an ask, a failure. */
  | { kind: 'boundary' }
  /** Ends every group and draws nothing. */
  | { kind: 'gap' }

export type BotStatusRun<Row> =
  | { kind: 'row'; row: Row }
  | { kind: 'updates'; item: BotItemNoteItem | null; rows: Row[] }

/** The rows in order, each group standing where its first update does. */
export function groupBotStatusRows<Row>(
  rows: readonly Row[],
  placeOf: (row: Row) => BotStatusPlace
): BotStatusRun<Row>[] {
  const runs: BotStatusRun<Row>[] = []
  const open = new Map<string | null, Row[]>()
  for (const row of rows) {
    const place = placeOf(row)
    if (place.kind === 'update') {
      const key = place.item?.uid ?? null
      const group = open.get(key)
      if (group) {
        group.push(row)
      } else {
        const started = [row]
        open.set(key, started)
        runs.push({ kind: 'updates', item: place.item, rows: started })
      }
      continue
    }
    if (place.kind === 'beside') {
      // Another bot's answer comes back with no item, and belongs below the request.
      open.delete(null)
    } else {
      open.clear()
    }
    if (place.kind !== 'gap') {
      runs.push({ kind: 'row', row })
    }
  }
  return runs
}
