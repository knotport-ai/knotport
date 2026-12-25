// News that may not wait, and the times a host has no room to judge any: what reaches the owner at
// once, what is held back, and that nothing held back is lost.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  checkFailed,
  journeyEdges,
  proposesEach,
  pullOpened
} from './goal-journey-host.test-fixture'

const API = 'acme/api'
const HOUR = 60 * 60 * 1000
const releases = {
  title: 'Watch releases',
  intent: 'Say at once when the default branch breaks.',
  probes: [
    {
      adapter: 'github_poll',
      target: { repo: API, what: 'checks' },
      urgentWhen: [{ event: 'ci_failed', where: { branch_is_default: true } }]
    },
    { adapter: 'github_poll', target: { repo: API, what: 'pulls' } }
  ]
}

let journey: Journey
beforeEach(async () => {
  journey = openJourney()
  await journey.goal(releases)
  // Past the goal's first week: a Thursday, its morning digest gone out with nothing to say.
  await journey.at(on(8, 9))
  await journey.until(on(8, 9, 30))
})
afterEach(() => journey.close())

const fails = (sha: string): void => checkFailed(API, 'build', sha.repeat(40))
/** Four pull requests: enough to be read together, and none that may interrupt. */
const ordinaryNews = (from = 100): void =>
  [0, 1, 2, 3].forEach((index) => pullOpened(API, from + index, `Change ${from + index}`))

describe('news that may not wait', () => {
  beforeEach(() => journey.answerWith(proposesEach({ urgency: 'urgent' })))

  it('reaches the owner at once, by itself, with one alert', async () => {
    fails('a')
    await journey.until(on(8, 9, 40))
    expect(await journey.presented()).toMatchObject([{ urgency: 'urgent', state: 'presented' }])
    expect(journey.goals.triageRunsSince('bot-1', 0)).toMatchObject({ urgent: 1 })
    expect(journey.needsYou()).toBe(1)
    expect(journey.badge()).toBe(1)
    expect(journey.notices).toHaveLength(1)
    expect((await journey.phone()).alerts).toBe(1)
    expect(journey.cards().filter(({ body }) => body.goalUrgent)).toHaveLength(1)
    // The next digest neither repeats it nor alerts again.
    await journey.until(on(8, 14))
    expect(journey.needsYou()).toBe(1)
    expect(journey.notices).toHaveLength(1)
    expect((await journey.phone()).alerts).toBe(1)
  })

  it('needs its owner’s condition: a run alone can’t make news urgent', async () => {
    ordinaryNews()
    await journey.until(on(8, 12, 55))
    expect(journey.runs()).toHaveLength(1)
    expect(journey.notices).toEqual([])
    expect(journey.needsYou()).toBe(0)
    await journey.until(on(8, 13))
    expect((await journey.presented()).map(({ urgency }) => urgency)).toEqual([
      'digest',
      'digest',
      'digest'
    ])
  })

  it('waits out quiet hours, then comes while it is still news', async () => {
    await journey.at(on(9, 5, 30))
    fails('b')
    await journey.until(on(9, 7, 55))
    expect(journey.runs()).toHaveLength(1)
    expect(journey.needsYou()).toBe(0)
    expect(journey.notices).toEqual([])
    await journey.until(on(9, 8))
    expect(await journey.presented()).toMatchObject([{ urgency: 'urgent' }])
    expect(journey.notices).toHaveLength(1)
  })

  it('joins the next digest when it is no longer news by then', async () => {
    await journey.at(on(8, 23))
    fails('c')
    await journey.until(on(9, 7, 55))
    expect(journey.needsYou()).toBe(0)
    await journey.until(on(9, 8))
    expect(await journey.presented()).toMatchObject([{ urgency: 'digest' }])
    expect(journey.cards().filter(({ body }) => body.goalUrgent)).toEqual([])
    expect(journey.notices).toHaveLength(1)
  })

  it('stops interrupting after two in a row were passed on', async () => {
    for (const sha of ['d', 'e']) {
      fails(sha)
      await journey.until(Date.now() + HOUR / 2)
      const [proposal] = await journey.presented()
      expect(proposal?.urgency).toBe('urgent')
      await journey.respond(proposal!.id, 'not_now')
      expect(journey.needsYou()).toBe(0)
    }
    expect(journey.notices).toHaveLength(2)
    await journey.at(on(9, 9))
    fails('f')
    await journey.until(on(9, 12, 55))
    expect(journey.goals.triageRunsSince('bot-1', on(9, 0))).toMatchObject({ urgent: 1 })
    expect(journey.needsYou()).toBe(0)
    expect(journey.notices).toHaveLength(2)
    await journey.until(on(9, 13))
    expect(await journey.presented()).toMatchObject([{ urgency: 'digest' }])
  })
})

describe('when the host has no room', () => {
  beforeEach(() => journey.answerWith(proposesEach()))

  it('reads everything once on battery, just before the digest needs it', async () => {
    journeyEdges.power.source = 'battery'
    ordinaryNews()
    await journey.until(on(8, 12, 10))
    expect(journey.runs()).toEqual([])
    await journey.until(on(8, 13))
    expect(journey.runs()).toHaveLength(1)
    expect(await journey.presented()).toHaveLength(3)
  })

  it('goes ahead once it is plugged in again', async () => {
    journeyEdges.power.source = 'battery'
    ordinaryNews()
    await journey.until(on(8, 10))
    expect(journey.runs()).toEqual([])
    journeyEdges.power.source = 'ac'
    await journey.until(on(8, 10, 5))
    expect(journey.runs()).toHaveLength(1)
  })

  it('judges what may not wait even on battery', async () => {
    journeyEdges.power.source = 'battery'
    journey.answerWith(proposesEach({ urgency: 'urgent' }))
    fails('a')
    await journey.until(on(8, 9, 40))
    expect(await journey.presented()).toMatchObject([{ urgency: 'urgent' }])
  })

  it('holds even urgent news while the computer is too hot, and brings it once it cools', async () => {
    journeyEdges.power.thermal = 'serious'
    journey.answerWith(proposesEach({ urgency: 'urgent' }))
    fails('a')
    await journey.until(on(8, 13, 30))
    expect(journey.runs()).toEqual([])
    expect(journey.badge()).toBe(0)
    journeyEdges.power.thermal = 'nominal'
    await journey.until(on(8, 13, 35))
    expect(await journey.presented()).toMatchObject([{ urgency: 'urgent' }])
  })

  it('starts nothing while it sleeps', async () => {
    journeyEdges.power.awake = false
    fails('a')
    await journey.until(on(8, 11))
    expect(journey.runs()).toEqual([])
    journeyEdges.power.awake = true
    await journey.until(on(8, 11, 5))
    expect(journey.runs()).toHaveLength(1)
  })

  it('tries less and less often while its provider is out, and reads it all once it is back', async () => {
    journey.answerWith(() => {
      throw new Error('signed out')
    })
    ordinaryNews()
    await journey.until(on(8, 12))
    // Five minutes, a quarter of an hour, then an hour: never once a minute.
    expect(journey.runs().length).toBeGreaterThan(2)
    expect(journey.runs().length).toBeLessThan(6)
    expect(await journey.engine.runsToday('bot-1')).toEqual({ total: 0, urgent: 0 })
    expect(journey.badge()).toBe(0)
    expect(journey.goals.pendingFindings('bot-1')).toHaveLength(4)
    journey.answerWith(proposesEach())
    await journey.until(on(8, 14))
    expect(journey.goals.pendingFindings('bot-1')).toEqual([])
    expect(await journey.presented()).toHaveLength(3)
  })

  it('keeps what a usage limit cut short, and reads it after the reset', async () => {
    journey.answerWith(() => ({ usageLimit: { resetsAt: on(8, 11, 30) } }))
    ordinaryNews()
    await journey.until(on(8, 11, 25))
    expect(journey.runs()).toHaveLength(1)
    expect(journey.goals.pendingFindings('bot-1')).toHaveLength(4)
    // A run its limit ended says nothing to the owner.
    expect(journey.badge()).toBe(0)
    expect(journey.notices).toEqual([])
    journey.answerWith(proposesEach())
    await journey.until(on(8, 13))
    expect(journey.runs()).toHaveLength(2)
    expect(journey.goals.pendingFindings('bot-1')).toEqual([])
    expect(await journey.presented()).toHaveLength(3)
  })
})
