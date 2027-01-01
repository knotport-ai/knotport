// Which items a bot is working on for its owner right now. The owner's comment on a bot's item mails that
// bot and wakes it; from the moment the comment is stored, the item's view says the bot is on it, until
// the bot answers on the item or the turn that took the mail ends however it ends (a reply, a silent end,
// a failure, a stop). Mail that never reaches a turn (the bot is gone or paused, the mail could not be
// stored, the chat's request failed) marks nothing. In memory only: after a restart no turn runs for it.
import type { Bot } from '../../shared/bot-types'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  orchestrationMailNotice,
  type AgentMessageSource
} from '../../shared/agent-session/journal/agent-session-message-source'
import { botItemEventId, isOpenBotItemStatus, type BotItem } from '../../shared/bots/bot-items'
import type { BotItemsRemote } from './bot-items-ops'
import type { BotItemMail, BotItemRecord } from './bot-items-schema'
import type { BotSessionWiringDeps } from './bot-session-wiring-deps'
import { BotTurnItems } from './bot-turn-items'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'

/** Past this, a mark nothing ended is dropped: a turn that took its mail ended unseen. */
export const BOT_ITEM_HANDLING_MAX_MS = 2 * 60 * 60_000
/** A comment's mail is stored within moments of it; one that never is (its mail was already sent, as
 *  for a retried comment the host had) leaves no mark past this. */
export const BOT_ITEM_HANDLING_EXPECT_MS = 30_000

/** A bot write that answers the owner: a comment, a status move, an edit or a hand-off. Linking a
 *  worker is not one: the turn goes on after it. */
const ANSWER_KINDS: ReadonlySet<string> = new Set(['commented', 'status', 'edited', 'reassigned'])

type Mark = {
  botId: string
  /** The owner's comment whose mail woke the bot. */
  eventId: number
  since: number
  /** The mail carrying it, once stored for a chat. */
  mail: { id: string; sessionId: string } | null
  /** That mail went into a turn of its chat. */
  taken: boolean
}

type MarkedItem = Pick<BotItemRecord, 'uid' | 'ownerBotId' | 'assigneeKind' | 'status'>
type Changed = (items: readonly Pick<BotItemRecord, 'uid' | 'ownerBotId'>[]) => void

/** Whether the owner's word on this item wakes a bot that will answer on it: the bot's own open item,
 *  not one assigned to the owner, of a bot that exists and is not paused. */
function wakesBot(item: MarkedItem, bot: Pick<Bot, 'id' | 'paused'> | undefined): boolean {
  return (
    bot !== undefined &&
    !bot.paused &&
    bot.id === item.ownerBotId &&
    item.assigneeKind !== 'owner' &&
    isOpenBotItemStatus(item.status)
  )
}

type ItemMail = {
  sessionId: string
  /** The items whose owner comments it carries. */
  uids: Set<string>
  /** A turn that may have read it is over. Found read later, it may be that turn's or the running one's. */
  mayBeEarlierTurns: boolean
}

/** Null when it can't be told, which is no answer to whether the mail was read. */
type MailRead = (mailId: string) => boolean | null

/** Whether the agent took an item mail whole: one that joins a turn already running is read by its end. */
export function botItemMailRead(
  runtime: Pick<KnotportRuntimeService, 'getOrchestrationDb'>
): MailRead {
  return (mailId) => {
    try {
      const mail = runtime.getOrchestrationDb().getMessageById(mailId)
      return mail ? mail.read === 1 : null
    } catch {
      return null
    }
  }
}

export class BotItemHandling {
  private readonly marks = new Map<string, Mark>()
  /** Kept for the whole turn, past the bot's answer on the item. */
  private readonly turns = new BotTurnItems()
  /** The items each mail with an owner's comments is about, until a turn is known to have had it. Apart
   *  from the marks: an answer or a newer comment takes one of those off, and the running turn may still be
   *  about its item. */
  private readonly mails = new Map<string, ItemMail>()

  constructor(
    /** These items' views changed. */
    private readonly changed: Changed,
    private readonly now: () => number = Date.now
  ) {}

  /** The owner's comment is stored and its mail owed: shown at once, before the mail is stored. */
  expect(item: MarkedItem, eventId: number, bot: Bot | undefined): void {
    if (!wakesBot(item, bot) || this.marks.get(item.uid)?.eventId === eventId) {
      return
    }
    const mark: Mark = {
      botId: item.ownerBotId,
      eventId,
      since: this.now(),
      mail: null,
      taken: false
    }
    this.marks.set(item.uid, mark)
    const unconfirmed = () => this.drop((held) => held === mark && held.mail === null)
    setTimeout(unconfirmed, BOT_ITEM_HANDLING_EXPECT_MS).unref?.()
  }

  /** A write's mail was stored for a chat: each owner comment in it marks its item. */
  mailed(owed: BotItemMail, bot: Bot, mail: { id: string; sessionId: string }): void {
    const marked: MarkedItem[] = []
    for (const { event, item } of owed.changes) {
      if (event.kind !== 'commented' || event.actor.kind !== 'owner' || !wakesBot(item, bot)) {
        continue
      }
      const known = this.marks.get(item.uid)
      const since = known?.eventId === event.id ? known.since : event.createdAt
      this.marks.set(item.uid, { botId: bot.id, eventId: event.id, since, mail, taken: false })
      const { uids, mayBeEarlierTurns } = this.mails.get(mail.id) ?? {
        uids: new Set<string>(),
        mayBeEarlierTurns: false
      }
      uids.add(item.uid)
      this.mails.set(mail.id, { sessionId: mail.sessionId, uids, mayBeEarlierTurns })
      if (known?.eventId !== event.id) {
        marked.push(item)
      }
    }
    if (marked.length > 0) {
      this.changed(marked)
    }
  }

  /** Sends a write's mail; a mark set before it was stored goes when it never was. */
  sending(send: (mail: BotItemMail) => Promise<boolean>): (mail: BotItemMail) => Promise<boolean> {
    return async (owed) => {
      try {
        return await send(owed)
      } finally {
        const events = new Set(owed.changes.map(({ event }) => event.id))
        this.drop((mark) => mark.mail === null && events.has(mark.eventId))
      }
    }
  }

  /** A message went into a new turn of this chat: the item mail it carries is that turn's. */
  handedOver(sessionId: string, from: AgentMessageSource | undefined): void {
    const notice = orchestrationMailNotice(from)
    if (!notice) {
      return
    }
    const ids = new Set(notice.messages.map((message) => message.messageId))
    for (const mark of this.marks.values()) {
      if (mark.mail && ids.has(mark.mail.id)) {
        mark.mail = { id: mark.mail.id, sessionId }
        mark.taken = true
      }
    }
    for (const id of ids) {
      this.mails.get(id)?.uids.forEach((uid) => this.turns.add(sessionId, uid, null))
      this.mails.delete(id)
    }
  }

  /** A turn of this chat added an item of its own. */
  added(sessionId: string, uid: string, turnItemId: string): void {
    this.turns.add(sessionId, uid, turnItemId)
  }

  /** The items this chat's running turn added, or took the owner's comment on; a comment still on its way
   *  to the chat is no part of the turn yet. Null while it can't be told whether the turn took one: its
   *  mail can't be looked up, or is read and an earlier turn may have done that. */
  ofTurn(sessionId: string, turnItemId: string, read: MailRead): string[] | null {
    const uids = new Set(this.turns.of(sessionId, turnItemId))
    const unsure: string[] = []
    for (const [mailId, mail] of this.mailsOf(sessionId)) {
      const isRead = read(mailId)
      if (isRead === false) {
        // No earlier turn had it, so a read from here on is the running turn's.
        mail.mayBeEarlierTurns = false
      } else if (isRead && !mail.mayBeEarlierTurns) {
        mail.uids.forEach((uid) => uids.add(uid))
      } else {
        unsure.push(...mail.uids)
      }
    }
    return unsure.every((uid) => uids.has(uid)) ? [...uids] : null
  }

  /** A turn of this chat ended, a silent or failed one too: the items whose mail it took are done.
   *  `read`: whether the agent took a mail whole, as one joining a turn already running is. */
  turnEnded(sessionId: string, read?: MailRead): void {
    this.turns.ended(sessionId)
    this.drop(
      (mark) => mark.mail?.sessionId === sessionId && (mark.taken || read?.(mark.mail.id) === true)
    )
    const waiting = new Set([...this.marks.values()].map(({ mail }) => mail?.id))
    for (const [mailId, mail] of this.mailsOf(sessionId)) {
      const isRead = read?.(mailId) ?? null
      // Still unread, it comes with a later turn. So may one nobody knows about while its item waits, but
      // the turn now over may have had that one.
      if (isRead ?? !waiting.has(mailId)) {
        this.mails.delete(mailId)
      } else {
        mail.mayBeEarlierTurns = isRead === null
      }
    }
  }

  /** A request of this chat failed or was refused: nothing it holds is being worked on. */
  failed(sessionId: string): void {
    this.turns.ended(sessionId)
    this.mailsOf(sessionId).forEach(([mailId]) => this.mails.delete(mailId))
    this.drop((mark) => mark.mail?.sessionId === sessionId)
  }

  /** The bot wrote on the item: once it answered after the owner's comment, the answer shows instead.
   *  The caller tells the item's views. */
  async botWrote(store: Pick<BotItemsRemote, 'events'>, uid: string, botId: string): Promise<void> {
    const mark = this.marks.get(uid)
    if (!mark || mark.botId !== botId) {
      return
    }
    const after = await store.events(uid, mark.eventId, 100).catch(() => [])
    const answered = after.some(
      (event) =>
        event.actor.kind === 'bot' && event.actor.botId === botId && ANSWER_KINDS.has(event.kind)
    )
    if (answered && this.marks.get(uid) === mark) {
      this.marks.delete(uid)
    }
  }

  /** What the item's view shows; a mark the item or its bot no longer allows goes. */
  of(item: MarkedItem, bots: readonly Bot[]): BotItem['handling'] {
    const mark = this.marks.get(item.uid)
    if (!mark) {
      return undefined
    }
    const bot = bots.find((entry) => entry.id === mark.botId)
    if (!wakesBot(item, bot) || this.now() - mark.since > BOT_ITEM_HANDLING_MAX_MS) {
      this.marks.delete(item.uid)
      return undefined
    }
    return { since: mark.since, eventId: botItemEventId(mark.eventId) }
  }

  clear(): void {
    this.marks.clear()
    this.turns.clear()
    this.mails.clear()
  }

  private mailsOf(sessionId: string): [string, ItemMail][] {
    return [...this.mails].filter(([, mail]) => mail.sessionId === sessionId)
  }

  private drop(test: (mark: Mark) => boolean): void {
    const dropped: Pick<BotItemRecord, 'uid' | 'ownerBotId'>[] = []
    for (const [uid, mark] of this.marks) {
      if (test(mark)) {
        this.marks.delete(uid)
        dropped.push({ uid, ownerBotId: mark.botId })
      }
    }
    if (dropped.length > 0) {
      this.changed(dropped)
    }
  }
}

/** The bot work record as the session wiring calls it, also telling item handling which item mail each
 *  new turn took. */
export function botWorkWithItemTurns(
  work: BotSessionWiringDeps['work'],
  handling: () => Pick<BotItemHandling, 'handedOver'> | undefined
): BotSessionWiringDeps['work'] {
  return {
    turnNote: (sessionId, message, botId) => work.turnNote(sessionId, message, botId),
    turnEnded: (sessionId) => work.turnEnded(sessionId),
    handedOver: (sessionId: string, message: AgentJournalMessageItem) => {
      work.handedOver(sessionId, message)
      handling()?.handedOver(sessionId, message.from)
    }
  }
}
