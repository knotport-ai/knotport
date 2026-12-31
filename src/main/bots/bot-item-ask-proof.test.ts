// What the item store proves of a chat's asks, and how little it reads for it.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { botItemEventId } from '../../shared/bots/bot-items'
import SyncDatabase from '../sqlite/sync-database'
import type { BotItemAskProofQuery } from './bot-item-ask-proof'
import { BOT_ITEM_ASK_PROOF_LIMITS } from './bot-item-ask-proof-limits'
import { BotItemsStore } from './bot-items-store'

const HARBOR = 'bot-harbor'
const FERRY = 'bot-ferry'
const AT = 1_800_000_000_000
const by = (botId: string) => ({ kind: 'bot', botId, chatId: `home-${botId}` }) as const

let root: string
let path: string
let store: BotItemsStore
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bot-item-ask-proof-'))
  path = join(root, 'items.sqlite')
  store = BotItemsStore.open(path)
})
afterEach(() => {
  vi.restoreAllMocks()
  store.dispose()
  rmSync(root, { recursive: true, force: true })
})

function adds(uid: string, botId = HARBOR, more: { actsForAccounts?: string[] } = {}): void {
  store.add(
    {
      uid,
      ownerBotId: botId,
      chatId: `home-${botId}`,
      source: { kind: 'home', title: null },
      title: `Work on ${uid}`,
      status: 'planned',
      links: [],
      ...more
    },
    by(botId),
    AT
  )
}

/** The item asks, and its owner answers unless it is left open. */
function asks(uid: string, botId = HARBOR, answer: string | null = 'Winter') {
  const ask = { questions: [{ prompt: 'Which fares?', options: [] }] }
  store.set(uid, { status: 'needs_you', ask }, by(botId), AT)
  const event = store.get(uid)!.questionEvent!
  if (answer !== null) {
    store.ownerComment(uid, answer, { kind: 'owner' }, [], AT, undefined, event)
  }
  return { ownerBotId: botId, uid, questionId: botItemEventId(event) }
}

const query = (asked: BotItemAskProofQuery['asks']): BotItemAskProofQuery => ({
  asks: asked,
  localBotIds: [HARBOR, FERRY],
  handingBotIds: [HARBOR, FERRY],
  handoffs: []
})

const answered = (asked: BotItemAskProofQuery['asks']): string[] =>
  store.askProofs(query(asked)).answered.map(({ uid }) => uid)

/** What each statement that touches an item's events was given, and the rows it brought back. */
function watchEvents(): { sql: string; args: unknown[]; rows: number }[] {
  const reads: { sql: string; args: unknown[]; rows: number }[] = []
  const prepare = SyncDatabase.prototype.prepare
  vi.spyOn(SyncDatabase.prototype, 'prepare').mockImplementation(function (
    this: SyncDatabase,
    sql: string
  ) {
    const statement = prepare.call(this, sql)
    if (!sql.includes('item_events')) {
      return statement
    }
    const all = statement.all.bind(statement)
    const get = statement.get.bind(statement)
    vi.spyOn(statement, 'all').mockImplementation((...args) => {
      const rows = all(...args)
      reads.push({ sql, args, rows: rows.length })
      return rows
    })
    vi.spyOn(statement, 'get').mockImplementation((...args) => {
      const row = get(...args)
      reads.push({ sql, args, rows: row ? 1 : 0 })
      return row
    })
    return statement
  })
  return reads
}

/** Reopened as a build that kept nothing of the items leaves them. */
function forgetsWaitingAsks(): void {
  store.dispose()
  const db = new SyncDatabase(path)
  db.exec('DELETE FROM item_waiting_asks')
  db.close()
  store = BotItemsStore.open(path)
}

it('proves an ask by its own item, and by no other', () => {
  adds('fares')
  const first = asks('fares')
  expect(store.askProofs(query([first]))).toEqual({
    named: [first],
    handedOver: [],
    answered: [{ ...first, version: store.get('fares')!.version }]
  })
  const second = asks('fares', HARBOR, null)
  expect(store.askProofs(query([first, second]))).toEqual({
    named: [first, second],
    handedOver: [],
    answered: []
  })
  // Asked by another item, which nothing says was handed over: whose ask it is stays open.
  adds('map')
  expect(store.askProofs(query([{ ...first, uid: 'map' }]))).toEqual({
    named: [],
    handedOver: [],
    answered: []
  })
})

it("reads no event of an item that isn't the owner's, or isn't the bot's that the chat says", () => {
  adds('theirs', HARBOR, { actsForAccounts: ['account-teammate'] })
  adds('remote', 'bot-elsewhere')
  adds('ferries', FERRY)
  const asked = [
    asks('theirs'),
    asks('remote', 'bot-elsewhere'),
    { ...asks('ferries', FERRY), ownerBotId: HARBOR },
    { ownerBotId: HARBOR, uid: 'gone', questionId: 'e1' }
  ]
  const reads = watchEvents()
  // Nor is any of them told to be its item's own ask, which only its events can prove.
  const nothing = { named: [], handedOver: [], answered: [] }
  expect(store.askProofs(query(asked))).toEqual(nothing)
  expect(reads).toEqual([])
  expect(
    store.ownerItemStandings(['theirs', 'remote', 'ferries'], [HARBOR, FERRY]).map(({ uid }) => uid)
  ).toEqual(['ferries'])
  expect(reads).toEqual([])
})

it('tells nothing of the asks of a bot that has left this computer, and reads none of them', () => {
  adds('ferries', FERRY)
  adds('origin')
  const own = asks('ferries', FERRY)
  const carried = { ...asks('origin'), uid: 'ferries', ownerBotId: FERRY }
  const asked = query([carried, own])
  const reads = watchEvents()
  expect(store.askProofs({ ...asked, localBotIds: [HARBOR], handingBotIds: [HARBOR] })).toEqual({
    named: [],
    handedOver: [],
    answered: []
  })
  expect(reads).toEqual([])
  expect(store.askProofs(asked).named).toEqual([own])
})

it('looks at the first forty asks only, and at no item but theirs', () => {
  const asked = Array.from({ length: 41 }, (_, index) => {
    adds(`item-${index}`)
    return asks(`item-${index}`)
  })
  for (const botId of [HARBOR, FERRY]) {
    adds(`unrelated-${botId}`, botId)
    asks(`unrelated-${botId}`, botId, null)
  }
  forgetsWaitingAsks()
  const reads = watchEvents()
  expect(answered(asked)).toEqual(asked.slice(0, 40).map(({ uid }) => uid))
  const given = JSON.stringify(reads.map(({ args }) => args))
  expect(given).not.toContain('unrelated')
  expect(given).not.toContain('item-40')
  expect(given).toContain('item-39')
})

/** Bot comments that ask nothing, as many as this on each item. */
function chatters(uids: readonly string[], count: number): void {
  store.dispose()
  const db = new SyncDatabase(path)
  for (const uid of uids) {
    db.prepare(
      `INSERT INTO item_events (item_uid, kind, actor, data, action, created_at)
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
        SELECT ?, 'commented', ?, '{"text":"Checked another pier."}', i + (SELECT max(id) FROM item_events), ? FROM n`
    ).run(count, uid, JSON.stringify(by(HARBOR)), AT)
  }
  db.close()
  store = BotItemsStore.open(path)
}

const rowsOf = (reads: readonly { rows: number }[]): number =>
  reads.reduce((sum, { rows }) => sum + rows, 0)

it('gives up on a long history nothing was kept of, after so many events for one and for all', () => {
  const asked = Array.from({ length: 6 }, (_, index) => {
    const uid = `item-${index}`
    adds(uid)
    return uid
  })
  chatters(asked, 1_100)
  const refs = asked.map((uid) => asks(uid))
  forgetsWaitingAsks()
  const reads = watchEvents()
  expect(answered(refs)).toEqual([])
  const { events, eventsPerAsk } = BOT_ITEM_ASK_PROOF_LIMITS
  // Every row that was fetched counts, whatever it was fetched for.
  expect(rowsOf(reads)).toBe(events)
  const pages = reads.filter(({ args }) => args[0] === 'item-0')
  expect(rowsOf(pages) + 1).toBe(eventsPerAsk)
  vi.restoreAllMocks()
  // Once the item keeps what it waits on, the answer is looked for from the ask on.
  store.viewRows(asked, true)
  expect(answered(refs)).toEqual(asked)
})

it.each([
  ['the last event it may read', 0, ['fares']],
  ['the one after', 1, []]
])('counts the check of what an item keeps: an answer that is %s', (_which, past, proven) => {
  adds('fares')
  chatters(['fares'], 780)
  const { questionId, ...ref } = asks('fares', HARBOR, null)
  store.viewRows(['fares'], true)
  const countOf = (): number => {
    const db = new SyncDatabase(path)
    const row = db.prepare("SELECT count(*) AS n FROM item_events WHERE item_uid = 'fares'").get()
    db.close()
    return Number(row?.n)
  }
  // Whose the ask is, the check of 65 events, then all of the item's up to the answer.
  const { eventsPerAsk } = BOT_ITEM_ASK_PROOF_LIMITS
  chatters(['fares'], eventsPerAsk - 1 - 65 - 1 - countOf() + past)
  expect(countOf()).toBe(eventsPerAsk - 1 - 65 - 1 + past)
  const asked = store.get('fares')!.questionEvent!
  store.ownerComment('fares', 'Winter', { kind: 'owner' }, [], AT, undefined, asked)
  const reads = watchEvents()
  expect(answered([{ ...ref, questionId }])).toEqual(proven)
  expect(reads.map(({ rows }) => rows).slice(0, 2)).toEqual([1, 65])
  expect(rowsOf(reads)).toBe(eventsPerAsk)
})

it("looks for the answer of an item's newest ask only", () => {
  adds('fares')
  const older = asks('fares')
  const newer = asks('fares')
  const reads = watchEvents()
  expect(store.askProofs(query([newer, older, newer]))).toMatchObject({
    named: [newer, older, newer],
    answered: [newer]
  })
  expect(reads.filter(({ args }) => args.length === 3 && args[2] === 50)).toHaveLength(1)
})

it("follows a handoff to the item that asks, for the owner's own bots only", () => {
  adds('mirror')
  adds('origin', FERRY)
  const ask = { ...asks('origin', FERRY), uid: 'mirror', ownerBotId: HARBOR }
  const unnamed = { originUid: 'origin', mirrorBotId: HARBOR, mirrorChatId: `home-${HARBOR}` }
  const handoffs = [{ ...unnamed, mirrorUid: 'mirror' }]
  expect(store.askProofs(query([ask]))).toEqual({ named: [], handedOver: [], answered: [] })
  const origin = { ...ask, uid: 'origin', ownerBotId: FERRY, version: store.get('origin')!.version }
  expect(store.askProofs({ ...query([ask]), handoffs })).toEqual({
    named: [],
    handedOver: [
      {
        ask: { ...ask, version: store.get('mirror')!.version },
        origin: { ...origin, number: store.get('origin')!.number, title: 'Work on origin' }
      }
    ],
    answered: [origin]
  })
  // One that names no item is about the chat's only open one.
  const about = () => store.askProofs({ ...query([ask]), handoffs: [unnamed] }).handedOver
  expect(about()).toHaveLength(1)
  adds('second')
  expect(about()).toEqual([])
  expect(
    store.askProofs({ ...query([ask]), handoffs, handingBotIds: [HARBOR] }).handedOver
  ).toEqual([])
  expect(store.askProofs({ ...query([ask]), handoffs, localBotIds: [HARBOR] })).toEqual({
    named: [],
    handedOver: [],
    answered: []
  })
})

it("tells an item's own ask from the one it carries for another", () => {
  adds('mirror')
  adds('origin', FERRY)
  const own = asks('mirror')
  const carried = { ...asks('origin', FERRY), uid: 'mirror', ownerBotId: HARBOR }
  const handoffs = [
    {
      originUid: 'origin',
      mirrorUid: 'mirror',
      mirrorBotId: HARBOR,
      mirrorChatId: `home-${HARBOR}`
    }
  ]
  const {
    named,
    handedOver,
    answered: proven
  } = store.askProofs({
    ...query([carried, own]),
    handoffs
  })
  expect(named).toEqual([own])
  expect(handedOver).toMatchObject([{ ask: carried, origin: { uid: 'origin' } }])
  expect(proven.map(({ uid }) => uid)).toEqual(['origin', 'mirror'])
})
