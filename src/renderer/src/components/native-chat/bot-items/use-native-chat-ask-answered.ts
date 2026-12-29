// Asks this window has proof the owner answered in full. The chat can't tell by itself: its notes say
// an item moved on, not whether a question was skipped on the way, and an answer given elsewhere (the
// item's page, the phone, another chat) lands in the item's own chat. So the item is read, from the
// ask on, and only its own events settle one. The chat then draws that ask as a line.
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { showBotItem } from '@/components/bots/items/use-bot-items'
import { readBots } from '@/lib/bot-catalog'
import type { BotRef } from '@/lib/bot-hosts'
import { decisionOutcome } from '../../../../../shared/bots/bot-decision-state'
import {
  botItemEventId,
  parseBotItemEventId,
  type BotItemEvent
} from '../../../../../shared/bots/bot-items'
import type {
  BotDecisionScope,
  NativeChatBotAskedItem
} from '../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'

/** Asks of chats no longer open that are still remembered; the oldest make room. */
const KEPT_ASKS = 1000
/** An item's events after its ask, a host page at a time; one that runs past this keeps its card. */
const MAX_PAGES = 20
/** A long history has an ask per item; read a few at a time. */
const MAX_READS = 4

/** One ask of one bot's item. Its bot and host are part of it: two bots can use the same item id. */
export type NativeChatAskRef = { uid: string; questionId: string }

/** An ask the chat's own notes say moved on. `ownerId`: the bot it was handed over from, if any;
 *  `since`: the row that says so. */
export type NativeChatAskCheck = NativeChatAskRef & { ownerId?: string; since: string }

/** The asks a chat's loaded rows hold, answered or not, and those of them to read, newest first. */
export type NativeChatLoadedAsks = {
  loaded: readonly NativeChatBotAskedItem[]
  unverified: readonly NativeChatAskCheck[]
}

let answered: ReadonlySet<string> = new Set()
const listeners = new Set<() => void>()
/** Each ask with the news it was read for, so the same news is read once. */
const readFor = new Map<string, Set<string>>()
/** The asks each open chat has loaded, however many. What is known of one is kept while a chat holds
 *  it: dropped, it would only be read again, and push out the next. */
const held = new Map<object, ReadonlySet<string>>()
const waiting: (() => Promise<void>)[] = []
let reading = 0

function askKey(hostId: string, botId: string, uid: string, questionId: string): string {
  return JSON.stringify([hostId, botId, uid, questionId])
}

/** Drops the oldest asks past those kept that no open chat holds, so there is no one to tell. */
function forgetOldAsks(): void {
  const chats = [...held.values()]
  const outdated = (asks: ReadonlySet<string> | ReadonlyMap<string, unknown>): string[] =>
    asks.size <= KEPT_ASKS
      ? []
      : [...asks.keys()]
          .filter((key) => !chats.some((loaded) => loaded.has(key)))
          .slice(0, -KEPT_ASKS)
  const old = new Set(outdated(answered))
  if (old.size > 0) {
    answered = new Set([...answered].filter((key) => !old.has(key)))
  }
  for (const key of outdated(readFor)) {
    readFor.delete(key)
  }
}

let forgetting = false

/** Once the commit under way is over: every chat in it has then said what it holds, whatever their
 *  order, so none loses an answer to one that spoke first. */
function forgetOldAsksSoon(): void {
  if (forgetting) {
    return
  }
  forgetting = true
  queueMicrotask(() => {
    forgetting = false
    forgetOldAsks()
  })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function reportNativeChatAskAnswered(
  bot: Pick<BotRef, 'hostId' | 'id'>,
  { uid, questionId }: NativeChatAskRef
): void {
  const key = askKey(bot.hostId, bot.id, uid, questionId)
  if (answered.has(key)) {
    return
  }
  answered = new Set(answered).add(key)
  readFor.delete(key)
  for (const listener of listeners) {
    listener()
  }
}

/** Reads the item to tell whether an ask was answered in full, once per `since`: what said it moved on
 *  (a note, a newer version of the item). A read that fails is tried again when asked again. */
export function verifyNativeChatAskAnswered(
  bot: BotRef,
  ask: NativeChatAskRef,
  since: string
): void {
  const key = askKey(bot.hostId, bot.id, ask.uid, ask.questionId)
  const news = readFor.get(key) ?? new Set<string>()
  if (answered.has(key) || news.has(since)) {
    return
  }
  readFor.set(key, news.add(since))
  waiting.push(async () => {
    try {
      if (await readAskAnswered(bot, ask)) {
        reportNativeChatAskAnswered(bot, ask)
      }
    } catch (error) {
      console.warn('[bots] items: reading what became of a question failed', error)
      news.delete(since)
    }
  })
  readNext()
}

function readNext(): void {
  while (reading < MAX_READS) {
    const next = waiting.shift()
    if (!next) {
      return
    }
    reading += 1
    void next().then(() => {
      reading -= 1
      readNext()
    })
  }
}

/** The host pages events forward from any id, so this starts at the ask however old it is. */
async function readAskAnswered(
  bot: BotRef,
  { uid, questionId }: NativeChatAskRef
): Promise<boolean> {
  const asked = parseBotItemEventId(questionId)
  if (!asked) {
    return false
  }
  const events: BotItemEvent[] = []
  let after = botItemEventId(asked - 1)
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const read = await showBotItem(bot, uid, { after })
    // Asked again since: the item waits on the owner, so the ask stays a card.
    if (read.item.status === 'needs_you') {
      return false
    }
    events.push(...read.events)
    const outcome = decisionOutcome(read.item, events, questionId)
    if (outcome !== 'unknown') {
      return outcome === 'answered'
    }
    if (!read.nextCursor || !events.some(({ id }) => id === questionId)) {
      return false
    }
    after = read.nextCursor
  }
  return false
}

/** Has the asks a chat's notes say moved on (`unverified`) read from their items, drawn or not, and
 *  holds on to what is known of every ask it has `loaded`. `home`: its bot. */
export function useNativeChatAskChecks(
  { loaded, unverified }: NativeChatLoadedAsks,
  home: BotRef | null
): void {
  const [chat] = useState(() => ({}))
  // A layout effect: held before the cards report or a read starts, which take an ordinary one. New
  // rows replace what the chat held in place, so there is no moment it seems to hold nothing.
  useLayoutEffect(() => {
    if (!home) {
      held.delete(chat)
      return
    }
    held.set(
      chat,
      new Set(
        loaded.flatMap(({ ownerId = home.id, uid, questionId }) =>
          questionId === undefined ? [] : [askKey(home.hostId, ownerId, uid, questionId)]
        )
      )
    )
    forgetOldAsksSoon()
  }, [chat, home, loaded])
  useLayoutEffect(
    () => () => {
      held.delete(chat)
    },
    [chat]
  )
  useEffect(() => {
    if (!home) {
      return
    }
    for (const { ownerId = home.id, since, uid, questionId } of unverified) {
      const bot =
        ownerId === home.id
          ? home
          : readBots().find(({ hostId, id }) => hostId === home.hostId && id === ownerId)
      if (bot) {
        verifyNativeChatAskAnswered(bot, { uid, questionId }, since)
      }
    }
  }, [home, unverified])
}

/** Whether an ask of this chat is one of those; undefined outside a bot's chat. */
export function useNativeChatAskAnswered(
  scope: Pick<BotDecisionScope, 'hostId' | 'botId'> | undefined
): ((item: NativeChatBotAskedItem) => boolean) | undefined {
  const known = useSyncExternalStore(subscribe, () => answered)
  return useMemo(
    () =>
      scope &&
      (({ ownerId, uid, questionId }) =>
        questionId !== undefined &&
        known.has(askKey(scope.hostId, ownerId ?? scope.botId, uid, questionId))),
    [scope, known]
  )
}
