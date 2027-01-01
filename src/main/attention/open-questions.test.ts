// What waited and was answered on another device meanwhile, from the bots' own items and proposals: it
// alerts nobody, however and whenever what waits is given out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ATTENTION_SETTINGS_DEFAULTS,
  type AttentionSettings
} from '../../shared/attention/attention-settings'
import { on, openJourney, type Journey } from '../bots/goals/goal-journey.test-fixture'
import { bot, proposesIn, superagent } from '../bots/goals/goal-rollup-journey.test-fixture'
import type { OwnerNotice } from '../runtime/push/notifications/owner-notice'
import { alertOfNotice } from './alert-of'
import type { AttentionAlert } from './attention-alert'
import { AttentionHost } from './attention-host'
import { AttentionStore } from './attention-store'
import {
  ATTENTION_STORE_OPS,
  callAttentionStoreOp,
  type AttentionStoreRemote
} from './attention-store-ops'
import { within } from './attention.test-fixture'

const HOUR = 60 * 60_000

let journey: Journey
let store: AttentionStore
let sent: OwnerNotice[]
let settings: AttentionSettings
let itemsFile: string
/** What happens on another device right after each call to the store, by its name. */
let after: Partial<Record<string, () => void>>

beforeEach(() => {
  journey = openJourney([superagent(), bot('docs'), bot('api')])
  store = AttentionStore.open(journey.paths.goals)
  itemsFile = journey.paths.items
  sent = []
  after = {}
  settings = { ...ATTENTION_SETTINGS_DEFAULTS, learning: false }
})
afterEach(() => {
  store.dispose()
  journey.close()
  vi.restoreAllMocks()
})

function start(): AttentionHost {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: one async function per listed op, which is what AttentionStoreRemote is.
  const calls = Object.fromEntries(
    ATTENTION_STORE_OPS.map((op) => [
      op,
      async (...args: unknown[]) => {
        const answer = structuredClone(callAttentionStoreOp(store, op, args))
        after[op]?.()
        return answer
      }
    ])
  ) as unknown as AttentionStoreRemote
  return new AttentionHost({
    store: () => ({ path: journey.paths.goals, calls }),
    files: () => ({ items: itemsFile, journal: '', orchestration: '', people: null }),
    settings: () => settings,
    desktopAway: () => true,
    timeZone: () => 'UTC',
    now: () => Date.now(),
    pushedSince: () => undefined,
    send: (notices, by) => {
      sent.push(...(by === 'desktop' ? notices : []))
      return 'sent'
    },
    answered: () => [],
    refresh: async () => undefined,
    changed: () => undefined
  })
}

const quiet = (hours = 2): void => {
  settings = { ...settings, doNotDisturbUntil: Date.now() + hours * HOUR }
}

/** The morning's briefing of two bots, kept back as its owner asked for quiet. */
async function briefed(host: AttentionHost) {
  const guide = proposesIn(journey, 'docs', 'Update the setup guide')
  const slow = proposesIn(journey, 'api', 'Look into the slow query')
  await journey.at(on(1, 8, 1))
  quiet()
  expect(journey.notices).toHaveLength(1)
  expect(await host.admits(alertOfNotice(journey.notices[0]!))).toBe(false)
  return { guide, slow }
}

/** Two hours later, when the owner’s quiet has ended. */
const later = (): void => void vi.setSystemTime(Date.now() + 2 * HOUR)

const WAYS = {
  'when quiet ends': async (host: AttentionHost) => {
    later()
    await host.tick()
  },
  'at the owner’s word': (host: AttentionHost) => host.deliverNow(),
  'after a restart': async () => {
    later()
    await start().tick()
  }
}

describe.each(Object.entries(WAYS))('a briefing given out %s', (_, giveOut) => {
  it('is gone once each of its proposals was answered on another device', async () => {
    const host = start()
    const { guide, slow } = await briefed(host)
    await journey.respond(guide, 'not_now', 'docs')
    await journey.respond(slow, 'accept', 'api')
    await giveOut(host)
    expect(sent).toEqual([])
    expect(store.state()).toMatchObject({ waiting: [], wakes: [] })
    expect(await host.card()).toBeNull()
  })

  it('tells only of the proposals that still wait', async () => {
    const host = start()
    const { guide } = await briefed(host)
    expect(store.state().waiting).toMatchObject([
      { title: 'Morning briefing', detail: 'Update the setup guide, and 1 more' }
    ])
    await journey.respond(guide, 'not_now', 'docs')
    await giveOut(host)
    const { wakes } = store.state()
    expect(wakes[0]!.alerts[0]!.target.briefing!.proposals).toMatchObject([
      { title: 'Look into the slow query' }
    ])
    expect((await start().card())!.alerts).toMatchObject([
      { title: 'Morning briefing', detail: 'Look into the slow query' }
    ])
  })
})

it('a briefing that still waits names what is left of it, after a restart too', async () => {
  const host = start()
  const { guide } = await briefed(host)
  await journey.respond(guide, 'not_now', 'docs')
  for (const running of [host, start()]) {
    expect((await running.view()).waiting).toMatchObject([{ detail: 'Look into the slow query' }])
  }
})

it('one briefing given out names what is left of every other, those on cards too', async () => {
  const host = start()
  const { guide } = await briefed(host)
  const alert = alertOfNotice(journey.notices[0]!)
  await host.deliverNow()
  // Two more tell of the same proposals: one kept so long that it is due, and one that is not.
  const { briefing } = alert.target
  const deadlines = briefing!.proposals.map((proposal, index) => ({
    ...proposal,
    deadlineAt: Date.now() + (proposal.id === guide ? 40 : 50 + index) * HOUR,
    tellBy: Date.now() + (proposal.id === guide ? 30 : 35 + index) * HOUR
  }))
  const target = { ...alert.target, briefing: { ...briefing!, proposals: deadlines } }
  quiet(20)
  expect(await host.admits({ ...alert, id: 'due' })).toBe(false)
  vi.setSystemTime(Date.now() + HOUR)
  const { deadlineAt, tellBy } = deadlines.find(({ id }) => id === guide)!
  expect(await host.admits({ ...alert, id: 'waits', target, deadlineAt, tellBy })).toBe(false)
  vi.setSystemTime(Date.now() + 13 * HOUR)
  after.settleAnswered = () => {
    after = {}
    within(journey.paths.goals, (db) =>
      db.prepare("UPDATE goal_proposals SET state = 'declined' WHERE id = ?").run(guide)
    )
  }
  await host.tick()
  const { waiting, wakes } = store.state()
  expect(waiting.map(({ id }) => id)).toEqual(['waits'])
  expect(wakes).toHaveLength(2)
  // What the host has at hand is what a restart would read, save for the words made of it.
  const known = ['waits', 'due', alert.id].map((id) => host.find(id)!)
  const stored = [...waiting, ...wakes.flatMap(({ alerts }) => alerts)]
  for (const { id, detail, ...alike } of known) {
    expect(detail).toBe('Look into the slow query')
    const kept = stored.find((other) => other.id === id)!
    expect([alike.target, alike.deadlineAt, alike.tellBy]).toEqual([
      kept.target,
      kept.deadlineAt,
      kept.tellBy
    ])
  }
  expect(host.find('waits')!.deadlineAt).toBeGreaterThan(deadlineAt)
  expect(host.find('waits')!.tellBy).toBeGreaterThan(tellBy)
})

it.each(Object.entries(WAYS))(
  'a briefing answered between the look and its card is on none, given out %s',
  async (_, giveOut) => {
    const host = start()
    await briefed(host)
    after.settleAnswered = () =>
      within(journey.paths.goals, (db) => db.exec("UPDATE goal_proposals SET state = 'declined'"))
    await giveOut(host)
    expect(sent).toEqual([])
    expect(store.state()).toMatchObject({ waiting: [], wakes: [] })
  }
)

describe('a proposal', () => {
  it.each([
    [
      'put off',
      (id: string) => {
        const owner = { kind: 'owner', device: 'phone' } as const
        journey.goals.snoozeProposal('docs', id, on(5, 8), owner)
        journey.goals.snoozeProposal('api', id, on(5, 8), owner)
      }
    ],
    [
      'of a goal that was paused',
      () => within(journey.paths.goals, (db) => db.exec("UPDATE goals SET status = 'paused'"))
    ],
    [
      'taken into a later briefing',
      () =>
        within(journey.paths.goals, (db) => db.exec("UPDATE goal_proposals SET rollup_id = 'next'"))
    ]
  ])('%s needs no alert', async (_, put) => {
    const host = start()
    const { guide, slow } = await briefed(host)
    put(guide)
    put(slow)
    later()
    await host.tick()
    expect(sent).toEqual([])
    expect(await host.card()).toBeNull()
  })

  it('that runs out soon is not sent once it was answered, and hurries none of the others', async () => {
    const host = start()
    const [one, two] = [proposesIn(journey, 'docs', 'One'), proposesIn(journey, 'api', 'Two')]
    await journey.at(on(1, 8, 1))
    quiet(6)
    const alert = alertOfNotice(journey.notices[0]!)
    const { briefing } = alert.target
    const deadlines: Record<string, number> = { [one]: on(1, 11), [two]: on(1, 13) }
    briefing!.proposals.forEach((proposal) => (proposal.deadlineAt = deadlines[proposal.id]!))
    expect(await host.admits({ ...alert, deadlineAt: on(1, 11) })).toBe(false)
    await journey.respond(one, 'not_now', 'docs')
    vi.setSystemTime(on(1, 10))
    await host.tick()
    expect(sent).toEqual([])
    expect(store.state().waiting).toMatchObject([{ deadlineAt: on(1, 13) }])
    vi.setSystemTime(on(1, 12))
    await host.tick()
    expect(sent).toMatchObject([{ title: 'Morning briefing', body: 'Two' }])
  })

  it('put aside by the briefing counts beside others, and alerts for nothing alone', async () => {
    const host = start()
    const { guide, slow } = await briefed(host)
    const alert = alertOfNotice(journey.notices[0]!)
    const { briefing } = alert.target
    const aside = briefing!.proposals.find(({ id }) => id === slow)!
    aside.aside = true
    expect(await host.admits(alert)).toBe(false)
    await journey.respond(guide, 'not_now', 'docs')
    later()
    await host.tick()
    expect(sent).toEqual([])
  })
})

describe('a bot’s question', () => {
  /** An item its bot put to the owner; the alert was for the event before the last. */
  function asked(): { uid: string; alert: AttentionAlert } {
    const actor = { kind: 'bot', botId: 'docs', chatId: 'home-docs' } as const
    const { uid } = journey.items.add(
      {
        ownerBotId: 'docs',
        chatId: 'home-docs',
        source: { kind: 'home', title: null },
        title: 'Ship the release',
        status: 'working',
        links: []
      },
      actor
    )
    ask(uid)
    const event = journey.items.get(uid)!.lastEventId
    return {
      uid,
      alert: {
        id: `ask-${uid}`,
        category: 'questions',
        blocking: 'soft',
        to: { desktop: true, phone: true },
        title: 'Docs asked you',
        target: { question: { uid, event } }
      }
    }
  }
  const ask = (uid: string): void =>
    void journey.items.set(
      uid,
      {
        status: 'needs_you',
        ask: { questions: [{ prompt: 'Which one?', options: [{ label: 'Yes' }, { label: 'No' }] }] }
      },
      { kind: 'bot', botId: 'docs', chatId: 'home-docs' }
    )

  it('still alerts while it waits for its answer', async () => {
    const host = start()
    const { alert } = asked()
    quiet()
    await host.admits(alert)
    later()
    await host.tick()
    expect(sent).toMatchObject([{ body: 'Docs asked you' }])
  })

  it.each([
    [
      'was answered',
      (uid: string) => journey.items.ownerComment(uid, 'Yes', { kind: 'owner' }, [])
    ],
    [
      'gave way to a later one',
      (uid: string) => {
        journey.items.ownerComment(uid, 'Yes', { kind: 'owner' }, [])
        ask(uid)
      }
    ],
    [
      'went with its item',
      (uid: string) =>
        within(journey.paths.items, (db) => db.prepare('DELETE FROM items WHERE uid = ?').run(uid))
    ]
  ])('alerts nobody once it %s', async (_, end) => {
    const host = start()
    const { uid, alert } = asked()
    quiet()
    await host.admits(alert)
    end(uid)
    later()
    await host.tick()
    expect(sent).toEqual([])
    expect(await host.card()).toBeNull()
  })

  it('is given out as it is when its item can’t be read', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const file of [journey.root, `${journey.root}/gone.sqlite`]) {
      const host = start()
      quiet()
      await host.admits({ ...asked().alert, id: file })
      itemsFile = file
      later()
      await host.tick()
    }
    expect(sent).toHaveLength(2)
    // One file is not a database; the other is just not there.
    expect(warned).toHaveBeenCalled()
  })
})
