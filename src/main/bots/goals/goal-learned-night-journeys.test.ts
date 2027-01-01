// A goal's quiet hours beside the night its owner was seen to keep, where every goal starts out with 22:00
// to 08:00: mostly 02:00 to 10:00 here, and once a night that begins before those hours do.
import { afterEach, describe, expect, it } from 'vitest'
import { DEADLINE_LEAD_MS, routeAttention } from '../../../shared/attention/attention-router'
import {
  ATTENTION_SETTINGS_DEFAULTS,
  type AttentionCategory
} from '../../../shared/attention/attention-settings'
import { learnedGoalHours } from '../../../shared/attention/quiet-hours'
import { computeRhythmProfile } from '../../../shared/attention/rhythm-model'
import { signalsOf, steadyDays } from '../../../shared/attention/rhythm.test-fixture'
import { computerTimeZone } from '../../../shared/attention/zoned-clock'
import type { Bot } from '../../../shared/bot-types'
import { GOAL_CADENCE_DEFAULTS } from '../../../shared/bots/bot-goal-cadence'
import { GoalDraftSchema } from '../../../shared/bots/bot-goals'
import { alertOfNotice } from '../../attention/alert-of'
import { journeyEdges } from './goal-journey-host.test-fixture'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { bot, briefingsIn, proposesIn, superagent } from './goal-rollup-journey.test-fixture'
import { madeGoal } from './goal-store.test-fixture'

let journey: Journey
afterEach(() => journey.close())

/** Goals read this computer's own clock, so the night is learned in its zone. */
const timeZone = computerTimeZone()
const nightsOf = (hours: { wake: string; sleep: string }, days = 42) =>
  computeRhythmProfile({
    signals: signalsOf(steadyDays({ timeZone, from: '2026-04-20', days, ...hours })),
    timeZone,
    now: on(0, 0)
  })
const quietBy = (
  profile: ReturnType<typeof nightsOf>,
  holding = true,
  letThrough: AttentionCategory[] = []
) =>
  learnedGoalHours(() => ({
    profile,
    timeZone,
    settings: { holding, letThrough },
    desktopAway: true
  }))
const lateSleeper = (holding: boolean, days = 42) =>
  quietBy(nightsOf({ wake: '10:00', sleep: '26:00' }, days), holding)

const given = () => briefingsIn(journey).length + journey.cards().filter(isDigest).length
const isDigest = ({ body }: { body: object }): boolean => 'goalDigest' in body

describe.each([
  ['a briefing', () => [superagent(), bot('docs')]],
  ['a bot’s own digest', () => [bot('docs')]]
])('%s', (_, bots) => {
  it('comes when the owner is up, not at eight', async () => {
    journey = openJourney(bots(), lateSleeper(true))
    proposesIn(journey, 'docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    await journey.at(on(1, 9, 40))
    expect(given()).toBe(0)
    expect(journey.notices).toEqual([])
    await journey.at(on(1, 9, 46))
    expect(given()).toBe(1)
    expect(journey.notices).toHaveLength(1)
  })

  it.each([
    ['holding is off', false, 42],
    ['little is known of them', true, 6]
  ])('comes at eight as before while %s', async (_reason, holding, days) => {
    journey = openJourney(bots(), lateSleeper(holding, days))
    proposesIn(journey, 'docs', 'Update the setup guide')
    await journey.at(on(1, 7, 59))
    expect(given()).toBe(0)
    await journey.at(on(1, 8, 1))
    expect(given()).toBe(1)
    expect(journey.notices).toHaveLength(1)
  })
})

it('alerts for a digest its chat took late while the owner is still up', async () => {
  journey = openJourney([bot('docs')], lateSleeper(true))
  proposesIn(journey, 'docs', 'Update the setup guide')
  journeyEdges.chatsTake = false
  await journey.at(on(1, 9, 46))
  expect(journey.notices).toEqual([])
  journeyEdges.chatsTake = true
  await journey.at(on(1, 22, 30))
  expect(given()).toBe(1)
  expect(journey.notices).toHaveLength(1)
})

it('brings a new Superagent what waits elsewhere once the owner is up, not at eight', async () => {
  const bots = [bot('docs')]
  journey = openJourney(bots, lateSleeper(true))
  proposesIn(journey, 'docs', 'Update the setup guide')
  await journey.at(on(1, 9, 46))
  bots.push(superagent())
  await journey.at(on(2, 8, 1))
  expect(briefingsIn(journey)).toEqual([])
  await journey.at(on(2, 9, 46))
  expect(briefingsIn(journey)).toHaveLength(1)
})

describe.each([
  ['through the Superagent', () => [superagent(), bot('docs')]],
  ['from the bot itself', () => [bot('docs')]]
])('something urgent %s', (_, bots) => {
  it('comes late in the evening to someone who is still up', async () => {
    journey = openJourney(bots(), lateSleeper(true))
    await journey.at(on(0, 23, 0))
    const before = journey.notices.length
    proposesIn(journey, 'docs', 'The release is blocked', 'urgent')
    await journey.at(on(0, 23, 10))
    expect(journey.notices).toHaveLength(before + 1)
  })

  it('never runs out for a learned night once its own hours would have let it by', async () => {
    journey = openJourney(bots(), lateSleeper(true))
    // Found at 05:30 it is news until 09:30, a quarter hour before this night ends.
    await journey.at(on(1, 5, 30))
    proposesIn(journey, 'docs', 'The release is blocked', 'urgent')
    await journey.at(on(1, 8, 20))
    expect(journey.notices).toEqual([])
    await journey.at(on(1, 8, 31))
    expect(journey.notices).toHaveLength(1)
  })

  it('found after an early bedtime goes out before its own hours would close over it', async () => {
    const early = nightsOf({ wake: '05:45', sleep: '20:45' })
    journey = openJourney(bots(), quietBy(early))
    await journey.at(on(1, 21, 30))
    const id = proposesIn(journey, 'docs', 'The release is blocked', 'urgent')
    await journey.at(on(1, 21, 31))
    expect(journey.notices).toHaveLength(1)
    // It is news until 01:30, and quiet from 22:00 on. The way out goes by that, or it would ring at 00:30.
    const alert = alertOfNotice(journey.notices[0]!)
    const deadlineAt = journey.goals.proposal(id)!.expiresAt!
    expect(deadlineAt).toBeCloseTo(on(2, 1, 30), -2)
    expect(alert).toMatchObject({ deadlineAt, tellBy: on(1, 21) })
    const moment = {
      now: on(1, 21, 31),
      timeZone,
      profile: early,
      settings: { ...ATTENTION_SETTINGS_DEFAULTS, holding: true },
      desktopAway: true
    }
    expect(routeAttention(alert, moment)).toEqual({ hold: false, reason: 'deadline' })
    expect(routeAttention({ ...alert, tellBy: undefined }, moment)).toEqual({
      hold: true,
      reason: 'asleep',
      until: deadlineAt - DEADLINE_LEAD_MS
    })
  })

  it.each([true, false])(
    'tells the rules when it runs out, and whether it may wake: %s',
    async (urgentDuringQuiet) => {
      journey = openJourney(bots())
      const draft = GoalDraftSchema.parse({
        title: 'docs watches',
        intent: 'Say when a release is blocked.',
        cadence: { ...GOAL_CADENCE_DEFAULTS, urgentDuringQuiet }
      })
      madeGoal(journey.goals, { botId: 'docs', draft }, on(0, 10))
      const id = proposesIn(journey, 'docs', 'The release is blocked', 'urgent')
      await journey.at(on(0, 10, 1))
      const { expiresAt } = journey.goals.proposal(id)!
      expect(expiresAt).toBeGreaterThan(on(0, 10, 1))
      expect(journey.notices).toHaveLength(1)
      expect(journey.notices[0]!.attention).toMatchObject({
        deadlineAt: expiresAt,
        ownerAsked: urgentDuringQuiet
      })
    }
  )
})

describe.each<[string, AttentionCategory, AttentionCategory, () => Bot[]]>([
  ['a briefing', 'briefings', 'questions', () => [superagent(), bot('docs')]],
  ['a bot’s own word', 'questions', 'briefings', () => [bot('docs')]]
])('%s, for an owner who always lets one kind through', (_, own, other, bots) => {
  it.each([
    ['its own', own, 1],
    ['the other', other, 0]
  ])('comes at eight, or not: %s', async (_kind, through, atEight) => {
    const late = nightsOf({ wake: '10:00', sleep: '26:00' })
    journey = openJourney(bots(), quietBy(late, true, [through]))
    proposesIn(journey, 'docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    expect(given()).toBe(atEight)
    await journey.at(on(1, 9, 46))
    expect(given()).toBe(1)
  })

  it.each([
    ['its own', own, 1],
    ['the other', other, 0]
  ])('comes at once when it is urgent, or not: %s', async (_kind, through, atOnce) => {
    const early = nightsOf({ wake: '05:45', sleep: '20:15' })
    journey = openJourney(bots(), quietBy(early, true, [through]))
    await journey.at(on(1, 20, 40))
    const before = journey.notices.length
    proposesIn(journey, 'docs', 'The release is blocked', 'urgent')
    await journey.at(on(1, 20, 41))
    expect(journey.notices).toHaveLength(before + atOnce)
    // The latest it can still be told, as its goal keeps quiet from 22:00 on.
    await journey.at(on(1, 21, 1))
    expect(journey.notices).toHaveLength(before + 1)
  })
})

it.each<[AttentionCategory, number]>([
  ['briefings', 1],
  ['questions', 0]
])('brings a new Superagent what waits at eight when it may: %s', async (through, atEight) => {
  const bots = [bot('docs')]
  const late = nightsOf({ wake: '10:00', sleep: '26:00' })
  journey = openJourney(bots, quietBy(late, true, [through]))
  proposesIn(journey, 'docs', 'Update the setup guide')
  await journey.at(on(1, 9, 46))
  bots.push(superagent())
  await journey.at(on(2, 8, 1))
  expect(briefingsIn(journey)).toHaveLength(atEight)
  await journey.at(on(2, 9, 46))
  expect(briefingsIn(journey)).toHaveLength(1)
})
