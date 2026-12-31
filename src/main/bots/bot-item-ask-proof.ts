// Which item really asks each of a chat's asks, and which of them the owner answered in full, as the
// items themselves prove it. Whose item it is is read first, from the item's row alone: no question or
// event of an item that isn't the owner's is read. The rows fetched for one ask and for all of them are
// limited; an ask the limit leaves untold isn't proven.
import { decisionOutcome } from '../../shared/bots/bot-decision-state'
import { visibleItemEvent } from '../../shared/bots/bot-item-activity'
import {
  botItemEventId,
  BOT_ITEM_LIMITS,
  isOpenBotItemStatus,
  parseBotItemEventId,
  type BotItemEvent
} from '../../shared/bots/bot-items'
import type SyncDatabase from '../sqlite/sync-database'
import { BOT_ITEM_ASK_PROOF_LIMITS } from './bot-item-ask-proof-limits'
import { keptWaitingAskOf, type EventRowsLeft } from './bot-item-waiting-ask-keep'
import {
  eventRecordOf,
  eventViewOf,
  integer,
  ITEM_DISPLAY_STATUS,
  itemRecordOf,
  text
} from './bot-items-rows'
import type { BotItemRecord } from './bot-items-schema'
import { isLocalOwnerTaskRecord } from './shared-task-links'
import type { SharedTaskHandoffSeed } from './shared-task-views'

/** An ask as its chat names it: the item, the bot whose item that is, and the comment that asks. */
export type BotItemAskRef = { ownerBotId: string; uid: string; questionId: string }

export type BotItemAskProofQuery = {
  /** In the order they matter; the ones past the limit are left out. */
  asks: readonly BotItemAskRef[]
  /** The bots of this computer's owner that work on it. */
  localBotIds: readonly string[]
  /** The ones of them that hand items over: a paused bot's stay as its own chat names them. */
  handingBotIds: readonly string[]
  handoffs: readonly SharedTaskHandoffSeed[]
}

export type BotItemAskProofs = {
  /** Asks known to be asked by the very item the chat names. One in neither this nor `handedOver` may
   *  be another item's. */
  named: BotItemAskRef[]
  /** Asks another bot's item asks, which was handed over to the one the chat names. */
  handedOver: {
    ask: ProvenBotItemAsk
    origin: ProvenBotItemAsk & { number: number; title: string }
  }[]
  /** By the item that really asks, and only its newest ask among these. */
  answered: ProvenBotItemAsk[]
}

/** With the version of its item this was read from. */
export type ProvenBotItemAsk = BotItemAskRef & { version: number }

/** Whose an item is, which never says what is on it. */
export type BotItemStanding = { uid: string; ownerBotId: string; version: number }

const IN_LIST = 'IN (SELECT value FROM json_each(?))'

/** The owner's own items among these, each of one of `botIds`; a teammate's is left out. */
export function readOwnerItemStandings(
  db: SyncDatabase,
  uids: readonly string[],
  botIds: readonly string[]
): BotItemStanding[] {
  return db
    .prepare(
      `SELECT uid, owner_bot_id, version FROM items
        WHERE uid ${IN_LIST} AND acts_for_accounts IS NULL AND owner_bot_id ${IN_LIST}`
    )
    .all(JSON.stringify([...new Set(uids)]), JSON.stringify(botIds))
    .map((row) => ({
      uid: text(row, 'uid'),
      ownerBotId: text(row, 'owner_bot_id'),
      version: integer(row, 'version')
    }))
}

/** All of it from one snapshot, so an item can't change hands between whose it is and what it says. */
export function readBotItemAskProofs(
  db: SyncDatabase,
  query: BotItemAskProofQuery,
  keepsWaitingAsks: boolean
): BotItemAskProofs {
  db.exec('BEGIN')
  try {
    return new AskProofRead(db, query, keepsWaitingAsks).run()
  } finally {
    db.exec('ROLLBACK')
  }
}

/** An ask by the item that really asks it, and what may still be fetched for it. */
type Asking = { item: BotItemRecord; questionId: string; asked: number; left: EventRowsLeft }

class AskProofRead {
  private eventsLeft: number = BOT_ITEM_ASK_PROOF_LIMITS.events
  private readonly localBotIds: string

  constructor(
    private readonly db: SyncDatabase,
    private readonly query: BotItemAskProofQuery,
    private readonly keepsWaitingAsks: boolean
  ) {
    this.localBotIds = JSON.stringify(query.localBotIds)
  }

  run(): BotItemAskProofs {
    const asks = this.query.asks.slice(0, BOT_ITEM_ASK_PROOF_LIMITS.asks)
    const own = new Map(
      readOwnerItemStandings(
        this.db,
        asks.map(({ uid }) => uid),
        this.query.localBotIds
      ).map((standing) => [standing.uid, standing])
    )
    const named: BotItemAskRef[] = []
    const handedOver: BotItemAskProofs['handedOver'] = []
    const newest = new Map<string, Asking>()
    for (const ask of asks) {
      const { questionId } = ask
      const asked = parseBotItemEventId(questionId)
      // None for a bot that is gone or isn't on this computer: what its item asked then can't be told now.
      const standing = own.get(ask.uid)
      const left = this.eventRowsForOne()
      const item =
        asked && standing?.ownerBotId === ask.ownerBotId ? this.askingItem(asked, left) : null
      if (!asked || !standing || !item) {
        continue
      }
      if (item.uid === ask.uid) {
        named.push(ask)
      } else if (this.isHandedOver(item, ask)) {
        const { ownerBotId, uid, version, number, title } = item
        handedOver.push({
          ask: { ...ask, version: standing.version },
          origin: { ownerBotId, uid, questionId, version, number, title }
        })
      } else {
        continue
      }
      if (asked > (newest.get(item.uid)?.asked ?? 0)) {
        newest.set(item.uid, { item, questionId, asked, left })
      }
    }
    const answered = [...newest.values()]
      .filter((asking) => this.isAnswered(asking))
      .map(({ item: { ownerBotId, uid, version }, questionId }) => ({
        ownerBotId,
        uid,
        questionId,
        version
      }))
    return { named, handedOver, answered }
  }

  private eventRowsForOne(): EventRowsLeft {
    let left: number = BOT_ITEM_ASK_PROOF_LIMITS.eventsPerAsk
    return {
      atMost: (rows) => Math.min(rows, left, this.eventsLeft),
      fetched: (rows) => {
        left -= rows
        this.eventsLeft -= rows
      }
    }
  }

  /** The item a comment is on, when that is the owner's own. */
  private askingItem(asked: number, left: EventRowsLeft): BotItemRecord | null {
    if (left.atMost(1) === 0) {
      return null
    }
    left.fetched(1)
    const row = this.db
      .prepare(
        `SELECT *, ${ITEM_DISPLAY_STATUS} AS display_status FROM items
          WHERE uid = (SELECT item_uid FROM item_events WHERE id = ?)
            AND acts_for_accounts IS NULL AND owner_bot_id ${IN_LIST}`
      )
      .get(asked, this.localBotIds)
    return row ? itemRecordOf(row) : null
  }

  private get(uid: string): BotItemRecord | null {
    const row = this.db.prepare('SELECT * FROM items WHERE uid = ?').get(uid)
    return row ? itemRecordOf(row) : null
  }

  /** Whether the bot of `ask` handed its item over to the bot that asks, as the desktop chat tells it. */
  private isHandedOver(origin: BotItemRecord, ask: BotItemAskRef): boolean {
    const mirror = this.get(ask.uid)
    const live = (item: BotItemRecord): boolean =>
      isOpenBotItemStatus(item.status) && isLocalOwnerTaskRecord(item)
    if (!mirror || origin.ownerBotId === mirror.ownerBotId || !live(origin) || !live(mirror)) {
      return false
    }
    const { handingBotIds } = this.query
    if (![origin, mirror].every(({ ownerBotId }) => handingBotIds.includes(ownerBotId))) {
      return false
    }
    const inChat = (chat: { botId: string; chatId: string } | null): boolean =>
      chat?.botId === mirror.ownerBotId && chat.chatId === mirror.chatId
    const seeds = this.query.handoffs.filter(
      ({ originUid, mirrorBotId, mirrorChatId }) =>
        originUid === origin.uid && inChat({ botId: mirrorBotId, chatId: mirrorChatId })
    )
    if (seeds.some(({ mirrorUid }) => mirrorUid === mirror.uid)) {
      return true
    }
    // One that names no item is about the chat's only open one.
    return (
      (seeds.some(({ mirrorUid }) => mirrorUid === undefined) || inChat(origin.madeBy)) &&
      this.isOnlyOpenItem(mirror)
    )
  }

  private isOnlyOpenItem({ uid, ownerBotId, chatId }: BotItemRecord): boolean {
    const rows = this.db
      .prepare(
        `SELECT uid FROM items WHERE owner_bot_id = ? AND chat_id = ?
            AND status IN ('planned', 'working', 'waiting', 'needs_you')
            AND acts_for_accounts IS NULL AND assignee_kind IS NULL AND reassign_event IS NULL
          LIMIT 2`
      )
      .all(ownerBotId, chatId)
    return rows.length === 1 && text(rows[0]!, 'uid') === uid
  }

  private isAnswered({ item, asked, left }: Asking): boolean {
    // Asked again since: the item waits on the owner, so the ask stays a card.
    if (item.status === 'needs_you') {
      return false
    }
    // The ask that waits, null for none; undefined when the item keeps none that still holds.
    const waiting = !isOpenBotItemStatus(item.status)
      ? null
      : this.keepsWaitingAsks
        ? keptWaitingAskOf(this.db, item.uid, left)
        : undefined
    if (waiting === asked) {
      return false
    }
    const events: BotItemEvent[] = []
    // Without what the item keeps of it, only its events from the first on tell what each reply answers.
    let after = waiting === undefined ? 0 : asked - 1
    for (;;) {
      const limit = left.atMost(BOT_ITEM_LIMITS.eventsPage)
      if (limit === 0) {
        return false
      }
      const page = this.eventsAfter(item.uid, after, limit)
      left.fetched(page.length)
      events.push(...page.map(eventViewOf).filter(visibleItemEvent))
      const outcome = decisionOutcome({ status: item.status }, events, botItemEventId(asked))
      if (outcome !== 'unknown') {
        return outcome === 'answered'
      }
      if (page.length < limit) {
        return false
      }
      after = page.at(-1)!.id
    }
  }

  private eventsAfter(uid: string, after: number, limit: number) {
    return this.db
      .prepare('SELECT * FROM item_events WHERE item_uid = ? AND id > ? ORDER BY id LIMIT ?')
      .all(uid, after, limit)
      .map(eventRecordOf)
  }
}
