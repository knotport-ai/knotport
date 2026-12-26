// Knotport checks back on open items nothing will move, on a widening schedule and whatever the bot's
// agent: Waiting with no wake at 4h, 24h and 3d, In progress with nothing running from 30 minutes.
import { describe, expect, it, vi } from 'vitest'
import type { BotItemLinkView } from '../../shared/bots/bot-items'
import {
  BOT_ITEM_CHECK_BACK,
  botItemCheckBackDue,
  botItemCheckBackText,
  type BotItemCheckBackCandidate
} from './bot-item-check-back'
import { tickBotItemCheckBacks } from './bot-item-check-back-runtime'
import { botItemChangeMail } from './bot-items-mail-text'
import { BotItemsStore } from './bot-items-store'
import type { BotItemRecord } from './bot-items-schema'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const T0 = 1_800_000_000_000
const bot = { kind: 'bot', botId: 'scout', chatId: 'home' } as const
const wake: BotItemLinkView = { kind: 'automation', ref: 'a', name: null, active: true }
const worker: BotItemLinkView = {
  kind: 'dispatch',
  ref: 'ctx_live',
  latest: null,
  title: 'Fix it',
  state: 'working',
  host: null,
  startedAt: T0,
  settledAt: null,
  report: null,
  pr: null
}

function candidate(status: 'waiting' | 'working', checkBacks = 0): BotItemCheckBackCandidate {
  return {
    uid: 'u',
    number: 3,
    ownerBotId: 'scout',
    chatId: 'home',
    status,
    activeAt: T0,
    checkBacks
  }
}

describe('the schedule', () => {
  it('checks back on Waiting at 4h, 24h and 3d, then stops', () => {
    expect(botItemCheckBackDue(candidate('waiting'), T0 + 4 * HOUR - 1)).toBe(false)
    expect(botItemCheckBackDue(candidate('waiting'), T0 + 4 * HOUR)).toBe(true)
    expect(botItemCheckBackDue(candidate('waiting', 1), T0 + 23 * HOUR)).toBe(false)
    expect(botItemCheckBackDue(candidate('waiting', 1), T0 + 24 * HOUR)).toBe(true)
    expect(botItemCheckBackDue(candidate('waiting', 2), T0 + 72 * HOUR)).toBe(true)
    expect(botItemCheckBackDue(candidate('waiting', 3), T0 + 30 * 24 * HOUR)).toBe(false)
  })

  it('checks back on In progress with nothing running from 30 minutes', () => {
    expect(botItemCheckBackDue(candidate('working'), T0 + 29 * MINUTE)).toBe(false)
    expect(botItemCheckBackDue(candidate('working'), T0 + 30 * MINUTE)).toBe(true)
  })

  it('says nothing for an item a wait or a live worker will move', () => {
    const at = T0 + 5 * HOUR
    const waiting = { status: 'waiting' as const, links: [] }
    expect(botItemCheckBackText(candidate('waiting'), waiting, at)).toMatch(
      /item 3 has been Waiting 5h with nothing set to wake you/
    )
    const woken = { ...waiting, links: [wake] }
    expect(botItemCheckBackText(candidate('waiting'), woken, at)).toBeNull()
    const run = {
      status: 'working' as const,
      links: [worker]
    }
    expect(botItemCheckBackText(candidate('working'), run, at)).toBeNull()
    expect(
      botItemCheckBackText(candidate('working'), { status: 'working', links: [] }, at)
    ).toMatch(/Reversible local work needs no leave: start it now/)
  })
})

function addItem(store: BotItemsStore, title: string, status: 'working' | 'planned' = 'working') {
  return store.add(
    {
      ownerBotId: 'scout',
      chatId: 'home',
      source: { kind: 'home', title: null },
      title,
      status,
      links: []
    },
    bot,
    T0
  ).uid
}

describe('the store', () => {
  it('finds idle open items, leaving out check-backs, usage-limit waits and snoozed ones', () => {
    const store = BotItemsStore.open(':memory:')
    try {
      const vendor = addItem(store, 'Quota from the vendor')
      store.set(vendor, { status: 'waiting', note: 'Vendor reply on the quota ticket' }, bot, T0)
      const limited = addItem(store, 'Long refactor')
      store.usageLimitWait(limited, 'Usage limit resets at 18:00', T0)
      const snoozed = addItem(store, 'Later')
      store.set(snoozed, { status: 'waiting', note: 'CI on main' }, bot, T0)
      store.ownerSnooze(
        {
          items: [{ uid: snoozed, othersLastEventId: store.get(snoozed)!.lastEventId }],
          until: T0 + 30 * 24 * HOUR
        },
        { kind: 'owner' },
        T0
      )
      const fresh = addItem(store, 'Just started')
      store.comment(fresh, 'Working on it.', bot, [], T0 + 4 * HOUR)

      const at = T0 + 4 * HOUR + MINUTE
      const found = store.checkBackCandidates(at, 30 * MINUTE)
      expect(found.map((row) => row.uid)).toEqual([vendor])
      expect(found[0]).toMatchObject({ status: 'waiting', activeAt: T0, checkBacks: 0, number: 1 })

      // A check-back is Knotport's, owes the chat mail, and never counts as the item moving.
      store.checkBack(vendor, 'Checking back.', at)
      // Not due again until the next step of its schedule, and then found with its check-back counted.
      expect(store.checkBackCandidates(at + HOUR, 30 * MINUTE).map((row) => row.uid)).not.toContain(
        vendor
      )
      expect(
        store.checkBackCandidates(T0 + 24 * HOUR, 30 * MINUTE).find((row) => row.uid === vendor)
      ).toMatchObject({ activeAt: T0, checkBacks: 1 })
      const { mails } = store.owedMail(0)
      const mail = mails.find((entry) => entry.changes.some(({ item }) => item.uid === vendor))!
      expect(mail.changes.at(-1)?.event.actor).toEqual({
        kind: 'knotport',
        why: BOT_ITEM_CHECK_BACK
      })
      expect(botItemChangeMail(mail.changes)?.body).toContain('[Knotport: Checking back.]')
    } finally {
      store.dispose()
    }
  })

  it('never lets items with no check-back left crowd a due one out of the read', () => {
    const store = BotItemsStore.open(':memory:')
    try {
      for (let n = 0; n < 200; n++) {
        const uid = addItem(store, `Exhausted ${n}`)
        store.set(uid, { status: 'waiting', note: 'Vendor reply on the ticket' }, bot, T0)
        for (const after of [4 * HOUR, 24 * HOUR, 72 * HOUR]) {
          store.checkBack(uid, 'Checking back.', T0 + after)
        }
      }
      const due = addItem(store, 'Due now')
      store.set(due, { status: 'waiting', note: 'Vendor reply on the quota' }, bot, T0 + MINUTE)
      expect(store.checkBackCandidates(T0 + 80 * HOUR, 30 * MINUTE).map((row) => row.uid)).toEqual([
        due
      ])
    } finally {
      store.dispose()
    }
  })
})

function harness(agent: string) {
  const store = BotItemsStore.open(':memory:')
  // The store reads and writes the ticker makes, async as a host's remote store is.
  const remote = {
    checkBackCandidates: async (...args: Parameters<BotItemsStore['checkBackCandidates']>) =>
      store.checkBackCandidates(...args),
    get: async (uid: string) => {
      const record = store.get(uid)
      hooks.afterRead?.(uid)
      return record
    },
    checkBack: async (...args: Parameters<BotItemsStore['checkBack']>) => store.checkBack(...args)
  }
  // What happens elsewhere between the ticker's read and its write.
  const hooks: { afterRead?: (uid: string) => void } = {}
  const wakes = new Set<string>()
  const sendOwedMail = vi.fn(async () => {})
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the ticker reads only these runtime fields.
  const runtime = {
    bots: { enabled: () => true, list: () => [{ id: 'scout', name: 'Scout', agent }] },
    botItems: {
      openedStore: () => remote,
      views: async (records: BotItemRecord[]) =>
        records.map((record) => ({
          uid: record.uid,
          status: record.status,
          links: wakes.has(record.uid) ? [{ kind: 'automation', ref: 'a', active: true }] : []
        })),
      changed: vi.fn(),
      sendOwedMail
    }
  } as unknown as Parameters<typeof tickBotItemCheckBacks>[0]
  return { store, runtime, wakes, sendOwedMail, hooks }
}

describe('the ticker', () => {
  it.each(['antigravity', 'claude'])(
    'wakes a %s bot on its widening schedule, a quarter hour apart',
    async (agent) => {
      const { store, runtime, sendOwedMail } = harness(agent)
      try {
        const uid = addItem(store, 'External check')
        store.set(uid, { status: 'waiting', note: 'Waiting for the vendor to reply' }, bot, T0)
        const idle = addItem(store, 'Idle work')
        const checks = () =>
          store.events(uid, 0, 50).filter((event) => event.actor.kind === 'knotport').length

        expect(await tickBotItemCheckBacks(runtime, T0 + 29 * MINUTE)).toBe(0)
        // The idle In progress item hears first, at 30 minutes.
        expect(await tickBotItemCheckBacks(runtime, T0 + 45 * MINUTE)).toBe(1)
        expect(store.events(idle, 0, 50).at(-1)?.actor).toEqual({
          kind: 'knotport',
          why: BOT_ITEM_CHECK_BACK
        })
        expect(await tickBotItemCheckBacks(runtime, T0 + 4 * HOUR)).toBe(2)
        expect(checks()).toBe(1)
        expect(sendOwedMail).toHaveBeenCalledTimes(2)
        // Within the quarter hour, nothing more.
        expect(await tickBotItemCheckBacks(runtime, T0 + 4 * HOUR + 5 * MINUTE)).toBe(0)
        await tickBotItemCheckBacks(runtime, T0 + 24 * HOUR)
        await tickBotItemCheckBacks(runtime, T0 + 72 * HOUR)
        await tickBotItemCheckBacks(runtime, T0 + 10 * 24 * HOUR)
        expect(checks()).toBe(3)
      } finally {
        store.dispose()
      }
    }
  )

  it('leaves alone a Waiting item something will wake', async () => {
    const { store, runtime, wakes } = harness('codex')
    try {
      const uid = addItem(store, 'PR review')
      store.set(uid, { status: 'waiting', note: 'Review on acme/app#12' }, bot, T0)
      wakes.add(uid)
      expect(await tickBotItemCheckBacks(runtime, T0 + 5 * HOUR)).toBe(0)
    } finally {
      store.dispose()
    }
  })

  it('writes nothing when the item moves between the read and the write', async () => {
    const { store, runtime, sendOwedMail, hooks } = harness('claude')
    try {
      const uid = addItem(store, 'Idle work')
      const at = T0 + 45 * MINUTE
      hooks.afterRead = (read) =>
        store.set(read, { status: 'waiting', note: 'Waiting for CI on acme/app#12' }, bot, at)
      expect(await tickBotItemCheckBacks(runtime, at)).toBe(0)
      expect(store.events(uid, 0, 50).filter((event) => event.actor.kind === 'knotport')).toEqual(
        []
      )
      expect(sendOwedMail).not.toHaveBeenCalled()
      expect(store.getStatus(uid)).toBe('waiting')
    } finally {
      store.dispose()
    }
  })

  it('reaches a due item behind two hundred with no check-back left', async () => {
    const { store, runtime } = harness('codex')
    try {
      for (let n = 0; n < 200; n++) {
        const uid = addItem(store, `Exhausted ${n}`)
        store.set(uid, { status: 'waiting', note: 'Vendor reply on the ticket' }, bot, T0)
        for (const after of [4 * HOUR, 24 * HOUR, 72 * HOUR]) {
          store.checkBack(uid, 'Checking back.', T0 + after)
        }
      }
      const due = addItem(store, 'Due now')
      store.set(due, { status: 'waiting', note: 'Vendor reply on the quota' }, bot, T0 + MINUTE)
      expect(await tickBotItemCheckBacks(runtime, T0 + 80 * HOUR)).toBe(1)
      expect(store.events(due, 0, 50).at(-1)?.actor).toEqual({
        kind: 'knotport',
        why: BOT_ITEM_CHECK_BACK
      })
    } finally {
      store.dispose()
    }
  })
})
