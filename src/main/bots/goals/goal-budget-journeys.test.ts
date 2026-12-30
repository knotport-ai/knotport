// What one computer's day has for its owner's attention: two runs that arrange a briefing and three
// urgent cards, whichever bots, goals and Superagents they come from.
import { afterEach, describe, expect, it } from 'vitest'
import { GOAL_LIMITS } from '../../../shared/bots/bot-goals'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  bot,
  briefingsIn,
  proposesIn,
  SUPERAGENT,
  superagent
} from './goal-rollup-journey.test-fixture'

let journey: Journey
afterEach(() => journey.close())

const arrangingRuns = () => journey.runs().filter(({ title }) => title === 'Briefing')
const urgentCards = () =>
  journey.cards().filter(
    ({ body }) =>
      'goalUrgent' in body ||
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only Knotport writes this field, in this shape.
      (body.goalRollup as { briefing?: string } | undefined)?.briefing === 'urgent'
  )

describe('runs that arrange a briefing', () => {
  it('are two a day, and another Superagent starts no count of its own', async () => {
    const chief = superagent()
    const second = superagent({
      id: 'second',
      name: 'Second',
      folder: 'second',
      chatSessionId: 'home-second',
      paused: true
    })
    journey = openJourney([chief, second, bot('docs'), bot('api')])
    const fresh = (round: string) => {
      for (const id of ['docs', 'api']) {
        for (const n of [1, 2]) {
          proposesIn(journey, id, `${round} ${id} ${n}`)
        }
      }
    }
    fresh('Morning')
    await journey.at(on(1, 7, 50))
    expect(arrangingRuns()).toHaveLength(1)
    // Its owner moves to another Superagent before the briefing is due: the same slot is not run again.
    chief.paused = true
    second.paused = false
    await journey.at(on(1, 7, 52))
    expect(arrangingRuns()).toHaveLength(1)
    await journey.at(on(1, 8))
    expect(briefingsIn(journey, 'second')).toHaveLength(1)

    fresh('Afternoon')
    await journey.at(on(1, 12, 50))
    expect(arrangingRuns()).toHaveLength(GOAL_LIMITS.rollupRunsPerDay)
    // The day is spent, for this one and for any other.
    const today = { since: on(1, 0), count: GOAL_LIMITS.rollupRunsPerDay }
    for (const botId of [SUPERAGENT, 'second', 'third']) {
      const run = { sessionId: `s-${botId}`, botId, slot: 'another', startedAt: on(1, 14) }
      expect(journey.goals.beginRollupTriage(run, today)).toBe(false)
    }
    const next = { sessionId: 's-next', botId: 'second', slot: 'next', startedAt: on(2, 7, 50) }
    expect(journey.goals.beginRollupTriage(next, { ...today, since: on(2, 0) })).toBe(true)
  })
})

describe('urgent cards', () => {
  it('are three a day over every goal of a bot that shows its own', async () => {
    journey = openJourney([superagent(), bot('docs', { goalUrgentDirect: true })])
    for (const n of [1, 2, 3, 4, 5]) {
      proposesIn(journey, 'docs', `Page ${n} is down`, 'urgent', `Watch page ${n}`)
    }
    await journey.at(on(0, 10, 5))
    expect(urgentCards()).toHaveLength(GOAL_LIMITS.urgentCardsPerDay)
    expect(urgentCards().every(({ sessionId }) => sessionId === 'home-docs')).toBe(true)
    // The other two are not lost: they join the briefing, which is due today as the goals are new.
    expect(briefingsIn(journey).flatMap(({ rows }) => rows)).toHaveLength(2)
    expect(journey.goals.goals('docs')).toHaveLength(6)
  })

  it('are three a day over bots that show their own and the Superagent’s chat together', async () => {
    journey = openJourney([
      superagent(),
      bot('docs', { goalUrgentDirect: true }),
      bot('api'),
      bot('web', { goalUrgentDirect: true }),
      bot('ops', { goalRollup: 'direct' })
    ])
    for (const id of ['docs', 'api', 'web', 'ops']) {
      proposesIn(journey, id, `${id} is down`, 'urgent')
    }
    await journey.at(on(0, 10, 5))
    expect(urgentCards()).toHaveLength(GOAL_LIMITS.urgentCardsPerDay)
    // A new day has its own three.
    await journey.at(on(1, 9, 30))
    proposesIn(journey, 'docs', 'docs is down again', 'urgent')
    await journey.at(on(1, 10))
    expect(urgentCards()).toHaveLength(GOAL_LIMITS.urgentCardsPerDay + 1)
  })

  it('are three a day without a Superagent as well', async () => {
    journey = openJourney([bot('docs'), bot('api')])
    for (const id of ['docs', 'api']) {
      for (const n of [1, 2]) {
        proposesIn(journey, id, `${id} ${n} is down`, 'urgent', `${id} watches ${n}`)
      }
    }
    await journey.at(on(0, 10, 5))
    expect(urgentCards()).toHaveLength(GOAL_LIMITS.urgentCardsPerDay)
  })
})
