// The pull request watches read on the host's tick: a merge or a close ends the watch and wakes the bot
// on its item, failed checks wake it to fix them, and the cycle cap asks the owner instead. A Needs you
// item keeps its watch, so the owner merging on GitHub wakes the bot to close it.
import { describe, expect, it, vi } from 'vitest'
import { BOT_ITEM_PR_WATCH } from './bot-item-check-back'
import { botItemChangeMail } from './bot-items-mail-text'
import { BotItemsStore } from './bot-items-store'
import {
  pollBotPrWatches,
  type BotPrWatchPollStore,
  type BotPrWatchState
} from './bot-pr-watch-poller'
import { botPrWatchStateOf, tickBotPrWatches } from './bot-pr-watch-runtime'

const NOW = 1_800_000_000_000
const MINUTE = 60_000
const PR = 'acme/app#12'
const bot = { kind: 'bot', botId: 'scout', chatId: 'home' } as const

function setup(status: 'working' | 'needs_you' = 'working') {
  const store = BotItemsStore.open(':memory:')
  const { uid } = store.add(
    {
      ownerBotId: 'scout',
      chatId: 'home',
      source: { kind: 'home', title: null },
      title: 'Fix the flaky upload',
      status: 'working',
      links: [{ kind: 'pr', ref: PR }]
    },
    bot,
    NOW
  )
  if (status === 'needs_you') {
    store.set(
      uid,
      { status: 'needs_you', ask: { questions: [{ prompt: 'Merge it?', options: [] }] } },
      bot,
      NOW
    )
  }
  // The worker boundary, as the host's remote store is: arguments and results cross as plain data.
  const cross =
    <A extends unknown[], R>(call: (...args: A) => R) =>
    async (...args: A): Promise<Awaited<R>> =>
      structuredClone(await call(...structuredClone(args)))
  const remote: BotPrWatchPollStore = {
    prWatchSync: cross((...args: Parameters<BotItemsStore['prWatchSync']>) =>
      store.prWatchSync(...args)
    ),
    prWatchArm: cross((...args: Parameters<BotItemsStore['prWatchArm']>) =>
      store.prWatchArm(...args)
    ),
    prWatchUpdate: cross((...args: Parameters<BotItemsStore['prWatchUpdate']>) =>
      store.prWatchUpdate(...args)
    ),
    prWatchMarkTerminal: cross((...args: Parameters<BotItemsStore['prWatchMarkTerminal']>) =>
      store.prWatchMarkTerminal(...args)
    ),
    prWatchNote: cross((...args: Parameters<BotItemsStore['prWatchNote']>) =>
      store.prWatchNote(...args)
    ),
    get: cross((uid: string) => store.get(uid))
  }
  const reads: BotPrWatchState[] = []
  const fetch = vi.fn(async () => reads.shift() ?? null)
  const polledAt = new Map<string, number>()
  const poll = (at: number) =>
    pollBotPrWatches({ store: remote, fetch, bots: new Set(['scout']), now: at, polledAt })
  const notes = () =>
    store
      .events(uid, 0, 100)
      .filter((event) => event.actor.kind === 'knotport' && event.actor.why === BOT_ITEM_PR_WATCH)
  const owedMailText = () =>
    store
      .owedMail(0)
      .mails.filter((mail) => mail.changes.some(({ item }) => item.uid === uid))
      .map((mail) => botItemChangeMail(mail.changes)?.body ?? '')
      .join('\n')
  return { store, remote, uid, reads, fetch, poll, notes, owedMailText }
}

const open = (checks: BotPrWatchState['checks'], headSha = 'a1'): BotPrWatchState => ({
  state: 'open',
  checks,
  headSha
})

describe('pollBotPrWatches', () => {
  it('watches a linked pull request and wakes the bot on its Needs you item when it merges', async () => {
    const { store, uid, reads, poll, notes, owedMailText } = setup('needs_you')
    try {
      reads.push(open('pending'))
      expect(await poll(NOW + MINUTE)).toEqual([])
      expect(store.prWatchByPr(PR)).toMatchObject([{ itemUid: uid, pausedReason: null }])
      reads.push({ state: 'merged', checks: 'passing', headSha: 'a1' })
      expect(await poll(NOW + 6 * MINUTE)).toEqual([
        { itemUid: uid, prSubject: PR, event: 'pr_merged' }
      ])
      expect(store.prWatchByPr(PR)).toMatchObject([{ pausedReason: 'merged' }])
      expect(notes()).toHaveLength(1)
      expect(owedMailText()).toMatch(/acme\/app#12 was merged[\s\S]*--maturity merged/)
      expect(store.getStatus(uid)).toBe('needs_you')
      // Ended, the watch is read no more.
      expect(await poll(NOW + 12 * MINUTE)).toEqual([])
    } finally {
      store.dispose()
    }
  })

  it('ends the watch on a close and wakes the bot to find out why', async () => {
    const { store, uid, reads, poll, notes, owedMailText } = setup()
    try {
      reads.push(open('pending'), { state: 'closed', checks: null, headSha: 'a1' })
      await poll(NOW + MINUTE)
      expect(await poll(NOW + 6 * MINUTE)).toMatchObject([{ event: 'pr_closed' }])
      expect(store.prWatchByPr(PR)).toMatchObject([{ pausedReason: 'closed' }])
      expect(notes()).toHaveLength(1)
      expect(owedMailText()).toContain('was closed without merging')
      expect(store.getStatus(uid)).toBe('working')
    } finally {
      store.dispose()
    }
  })

  it('wakes the bot once per failing head, and asks the owner at the cycle cap', async () => {
    const { store, uid, reads, poll, notes } = setup()
    try {
      reads.push(open('pending'), open('failing'), open('failing'), open('failing', 'b2'))
      await poll(NOW + MINUTE)
      expect(await poll(NOW + 6 * MINUTE)).toMatchObject([{ event: 'ci_failed' }])
      // The same failing head is no news.
      expect(await poll(NOW + 12 * MINUTE)).toEqual([])
      expect(notes()).toHaveLength(1)
      // A new head failing again reaches the cap: the watch pauses and the owner is asked instead.
      expect(await poll(NOW + 18 * MINUTE)).toEqual([])
      expect(store.prWatchByPr(PR)).toMatchObject([
        { pausedReason: 'ci_conflict_cap', ciCycles: 2 }
      ])
      expect(store.getStatus(uid)).toBe('needs_you')
      expect(notes()).toHaveLength(1)
    } finally {
      store.dispose()
    }
  })

  it('reads nothing for a bot that is gone, and skips a pull request it cannot read', async () => {
    const { store, remote, fetch } = setup()
    try {
      const polledAt = new Map<string, number>()
      expect(
        await pollBotPrWatches({ store: remote, fetch, bots: new Set(), now: NOW, polledAt })
      ).toEqual([])
      expect(fetch).not.toHaveBeenCalled()
      fetch.mockRejectedValueOnce(new Error('gh: not found'))
      expect(
        await pollBotPrWatches({
          store: remote,
          fetch,
          bots: new Set(['scout']),
          now: NOW,
          polledAt
        })
      ).toEqual([])
    } finally {
      store.dispose()
    }
  })
})

describe('tickBotPrWatches', () => {
  it('polls at its own pace and sends the mail that wakes the bot', async () => {
    const { store, remote, uid, reads } = setup('needs_you')
    try {
      const changed = vi.fn()
      const sendOwedMail = vi.fn(async () => {})
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the tick reads only these runtime fields.
      const runtime = {
        bots: { enabled: () => true, list: () => [{ id: 'scout' }] },
        botItems: { openedStore: () => remote, changed, sendOwedMail }
      } as unknown as Parameters<typeof tickBotPrWatches>[0]
      const fetch = vi.fn(async () => reads.shift() ?? null)
      reads.push(open('pending'), { state: 'merged', checks: 'passing', headSha: 'a1' })
      expect(await tickBotPrWatches(runtime, NOW, fetch)).toBe(0)
      // Within five minutes, nothing is read.
      expect(await tickBotPrWatches(runtime, NOW + MINUTE, fetch)).toBe(0)
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(await tickBotPrWatches(runtime, NOW + 5 * MINUTE, fetch)).toBe(1)
      expect(changed).toHaveBeenCalledWith([expect.objectContaining({ uid })])
      expect(sendOwedMail).toHaveBeenCalledTimes(1)
    } finally {
      store.dispose()
    }
  })
})

describe('botPrWatchStateOf', () => {
  it('reads state, head and checks from gh', () => {
    expect(
      botPrWatchStateOf({
        state: 'OPEN',
        headRefOid: 'abc',
        statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'FAILURE' }]
      })
    ).toEqual({ state: 'open', checks: 'failing', headSha: 'abc' })
    expect(
      botPrWatchStateOf({
        state: 'OPEN',
        headRefOid: 'abc',
        statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: '' }]
      })
    ).toMatchObject({ checks: 'pending' })
    expect(botPrWatchStateOf({ state: 'MERGED', statusCheckRollup: [] })).toEqual({
      state: 'merged',
      checks: null,
      headSha: null
    })
    expect(botPrWatchStateOf({ state: 'DRAFT' })).toBeNull()
    expect(botPrWatchStateOf('nope')).toBeNull()
  })
})
