// An alert of a goal's that went out only at a second try, once its owner's learned night had begun: it is
// kept on disk like any other and goes out in time, never dropped with the first try and never past when
// it runs out.
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ATTENTION_SETTINGS_DEFAULTS,
  type AttentionSettings
} from '../../shared/attention/attention-settings'
import type { GoalHours } from '../../shared/attention/quiet-hours'
import { computeRhythmProfile, learnedSleepAt } from '../../shared/attention/rhythm-model'
import { signalsOf, steadyDays } from '../../shared/attention/rhythm.test-fixture'
import { computerTimeZone } from '../../shared/attention/zoned-clock'
import { journeyEdges } from '../bots/goals/goal-journey-host.test-fixture'
import { on, openJourney, type Journey } from '../bots/goals/goal-journey.test-fixture'
import {
  bot,
  briefingsIn,
  proposesIn,
  superagent
} from '../bots/goals/goal-rollup-journey.test-fixture'
import type { OwnerNotice } from '../runtime/push/notifications/owner-notice'
import { alertOfNotice } from './alert-of'
import type { AlertOutcome } from './attention-alert'
import { AttentionHost } from './attention-host'
import { AttentionStore } from './attention-store'
import {
  ATTENTION_STORE_OPS,
  callAttentionStoreOp,
  type AttentionStoreRemote
} from './attention-store-ops'
import { within } from './attention.test-fixture'

/** Goals read this computer's own clock, so the night is learned in its zone. */
const timeZone = computerTimeZone()

let journey: Journey
let store: AttentionStore
let host: AttentionHost
let settings: AttentionSettings
/** What went out at once, and what did after it had waited. */
let atOnce: OwnerNotice[]
let released: OwnerNotice[]
/** What becomes of one that goes out at once. */
let reached: AlertOutcome
let away: boolean
/** What is still to do as an alert is about to be on disk. */
let beforeHold: () => Promise<void>

afterEach(() => {
  store.dispose()
  journey.close()
})

/** Bots whose owner sleeps from half past eight in the evening, long before the 22:00 every goal starts
 *  with, over an attention host that knows it. */
async function earlySleeper(bots: Parameters<typeof openJourney>[0]): Promise<void> {
  const hours: GoalHours = {
    quiet: (...asked) => host.goalHours.quiet(...asked),
    silent: (...asked) => host.goalHours.silent(...asked),
    tellBy: (...asked) => host.goalHours.tellBy(...asked)
  }
  journey = openJourney(bots, hours)
  store = AttentionStore.open(journey.paths.goals)
  settings = { ...ATTENTION_SETTINGS_DEFAULTS, holding: true, learning: false }
  atOnce = []
  released = []
  reached = 'sent'
  away = true
  beforeHold = async () => undefined
  const days = steadyDays({
    timeZone,
    from: '2026-04-20',
    days: 42,
    wake: '05:30',
    sleep: '20:15'
  })
  const profile = computeRhythmProfile({ signals: signalsOf(days), timeZone, now: on(0, 0) })
  expect(learnedSleepAt(profile, on(1, 20, 29), timeZone)).toBeNull()
  expect(learnedSleepAt(profile, on(1, 20, 30), timeZone)).toMatchObject({ confidence: 'high' })
  within(journey.paths.goals, (db) =>
    db.prepare('UPDATE attention_rhythm SET profile = ?').run(JSON.stringify(profile))
  )
  host = start()
  journey.runtime.dispatchOwnerNotice = async (notice) => {
    if (!(await host.admits(alertOfNotice(notice)))) {
      return 'held'
    }
    atOnce.push(...(reached === 'sent' ? [notice] : []))
    return reached
  }
  await host.tick()
}

function start(): AttentionHost {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: one async function per listed op, which is what AttentionStoreRemote is.
  const calls = Object.fromEntries(
    ATTENTION_STORE_OPS.map((op) => [
      op,
      async (...args: unknown[]) => {
        await (op === 'hold' ? beforeHold() : undefined)
        return structuredClone(callAttentionStoreOp(store, op, args))
      }
    ])
  ) as unknown as AttentionStoreRemote
  return new AttentionHost({
    store: () => ({ path: journey.paths.goals, calls }),
    files: () => ({ items: journey.paths.items, journal: '', orchestration: '', people: null }),
    settings: () => settings,
    desktopAway: () => away,
    timeZone: () => timeZone,
    now: () => Date.now(),
    pushedSince: () => undefined,
    send: (notices, by) => {
      released.push(...(by === 'desktop' ? notices : []))
      return 'sent'
    },
    answered: () => [],
    refresh: async () => undefined,
    changed: () => undefined
  })
}

/** The scheduler's minute there, and then the attention host's. */
const minuteAt = async (hour: number, minute: number): Promise<void> => {
  await journey.at(on(1, hour, minute))
  await host.tick()
}

const cards = (): number =>
  briefingsIn(journey).length + journey.cards().filter(({ body }) => 'goalUrgent' in body).length

/** Found a minute before the night, so it is news until 00:29, and its chat takes no card yet. Answers
 *  with when it runs out. */
async function foundAtTheEdge(): Promise<number> {
  await minuteAt(20, 0)
  vi.setSystemTime(on(1, 20, 29))
  const id = proposesIn(journey, 'docs', 'The release is blocked', 'urgent')
  journeyEdges.chatsTake = false
  await minuteAt(20, 29)
  expect(cards()).toBe(0)
  expect([...atOnce, ...store.state().waiting]).toEqual([])
  journeyEdges.chatsTake = true
  const { expiresAt } = journey.goals.proposal(id)!
  expect(expiresAt).toBeCloseTo(on(2, 0, 29), -2)
  return expiresAt!
}

describe.each([
  [
    'through the Superagent',
    () => [superagent(), bot('docs')],
    () => journey.goals.undeliveredRollups()
  ],
  ['from the bot itself', () => [bot('docs')], () => journey.goals.unsentDigests('docs')]
])('something urgent %s, whose card is tried again in the night', (_, bots, unsent) => {
  it('waits on disk and goes out by itself before its goal keeps quiet', async () => {
    await earlySleeper(bots())
    const deadlineAt = await foundAtTheEdge()
    await minuteAt(20, 31)
    expect(cards()).toBe(1)
    expect(atOnce).toEqual([])
    expect(store.state().waiting).toMatchObject([
      { reason: 'asleep', deadlineAt, tellBy: on(1, 21), releaseAt: on(1, 21) }
    ])
    await minuteAt(20, 59)
    expect(released).toEqual([])
    await minuteAt(21, 0)
    expect(released).toHaveLength(1)
    expect(released[0]!.body).toContain('The release is blocked')
    await minuteAt(21, 1)
    await minuteAt(21, 30)
    expect([atOnce.length, released.length]).toEqual([0, 1])
  })

  it('still goes out in time when the app starts anew meanwhile', async () => {
    await earlySleeper(bots())
    await foundAtTheEdge()
    await minuteAt(20, 31)
    host = start()
    await minuteAt(20, 40)
    expect(released).toEqual([])
    await minuteAt(21, 0)
    expect(released).toHaveLength(1)
  })

  it('counts as sent only once its alert is on disk', async () => {
    await earlySleeper(bots())
    await foundAtTheEdge()
    const open: number[] = []
    beforeHold = async () => {
      await journey.settle()
      open.push(unsent().length)
    }
    await minuteAt(20, 31)
    expect(open).toEqual([1])
    expect(unsent()).toEqual([])
  })

  it.each(['failed', 'none', 'sent'] as const)(
    'is owed still when it could neither wait nor go out, and only then: %s',
    async (outcome) => {
      await earlySleeper(bots())
      await foundAtTheEdge()
      beforeHold = () => Promise.reject(new Error('The disk is full'))
      reached = outcome
      await minuteAt(20, 31)
      expect(cards()).toBe(1)
      expect(store.state().waiting).toEqual([])
      expect(unsent()).toHaveLength(outcome === 'failed' ? 1 : 0)
      const went = atOnce.length
      // The next minute there is room again: the alert waits, and its card is not written twice.
      beforeHold = async () => undefined
      await minuteAt(20, 32)
      expect(cards()).toBe(1)
      expect(unsent()).toEqual([])
      expect(store.state().waiting).toHaveLength(outcome === 'failed' ? 1 : 0)
      await minuteAt(21, 0)
      expect([went, released.length]).toEqual([
        outcome === 'sent' ? 1 : 0,
        outcome === 'failed' ? 1 : 0
      ])
    }
  )

  it('is told at once when the second try falls inside its goal’s own hours', async () => {
    await earlySleeper(bots())
    // Found at 21:59 with its owner still here, so it is news until 01:59. Then they leave.
    away = false
    await minuteAt(21, 50)
    vi.setSystemTime(on(1, 21, 59))
    const id = proposesIn(journey, 'docs', 'The release is blocked', 'urgent')
    journeyEdges.chatsTake = false
    await minuteAt(21, 59)
    expect([cards(), atOnce.length]).toEqual([0, 0])
    journeyEdges.chatsTake = true
    away = true
    reached = 'failed'
    await minuteAt(22, 1)
    expect(cards()).toBe(1)
    expect(unsent()).toHaveLength(1)
    reached = 'sent'
    await minuteAt(22, 2)
    expect(unsent()).toEqual([])
    // Never kept for the morning, by when nobody could answer it.
    expect(store.state().waiting).toEqual([])
    const deadlineAt = journey.goals.proposal(id)!.expiresAt!
    expect(deadlineAt).toBeCloseTo(on(2, 1, 59), -2)
    expect(atOnce).toMatchObject([
      { attention: { deadlineAt, tellBy: on(1, 21), ownerAsked: false } }
    ])
    await minuteAt(22, 3)
    expect([atOnce.length, released.length]).toEqual([1, 0])
  })
})
