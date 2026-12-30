// Putting a briefed proposal off: it comes back when it was told to, however long that is, and touches
// only what still waits.
import { afterEach, expect, it } from 'vitest'
import { consolidateGoalFeedback, goalPreferences } from './goal-feedback-memory'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  arranges,
  bot,
  briefingsIn,
  proposesIn,
  SUPERAGENT,
  superagent
} from './goal-rollup-journey.test-fixture'

let journey: Journey
afterEach(() => journey.close())

const snoozes = (botId: string, proposalId: string, until: number | null, covers: string[] = []) =>
  journey.call('bots.proposals.snooze', { botId, proposalId, until, covers })
const proposal = (id: string) => journey.goals.proposal(id)!
const taught = (botId: string) => journey.goals.owedFeedback(botId).map(({ kind }) => kind)

/** The guide from two bots on one row, and what else there is. */
async function merged() {
  journey = openJourney([superagent(), bot('docs'), bot('api')])
  const ids = {
    guide: proposesIn(journey, 'docs', 'Update the setup guide'),
    guide2: proposesIn(journey, 'api', 'Rewrite the setup guide'),
    query: proposesIn(journey, 'api', 'Fix the slow query'),
    typo: proposesIn(journey, 'docs', 'Fix a typo')
  }
  journey.answerWith(
    arranges((ref) => ({
      rank: [ref('Update the setup guide')],
      merge: [{ keep: ref('Update the setup guide'), also: [ref('Rewrite the setup guide')] }]
    }))
  )
  await journey.at(on(1, 7, 50))
  await journey.at(on(1, 8))
  return ids
}

it('brings one back that was put off for longer than a proposal waits', async () => {
  journey = openJourney([superagent(), bot('docs')])
  const id = proposesIn(journey, 'docs', 'Update the setup guide')
  const left = proposesIn(journey, 'docs', 'Fix a typo')
  await journey.at(on(1, 8, 1))
  await snoozes('docs', id, on(9, 8))
  // The other one had its week and ran out; this one is still put off.
  await journey.at(on(8, 9))
  expect([proposal(left).state, proposal(id).state]).toEqual(['expired', 'presented'])
  // The computer sleeps through the time it was to come back, too.
  await journey.at(on(9, 13, 1))
  expect(briefingsIn(journey).at(-1)!.rows).toMatchObject([{ id }])
  expect(proposal(id)).toMatchObject({ state: 'presented', snoozedUntil: null })
  // From then it has its whole week.
  await journey.at(on(16, 13))
  expect(proposal(id).state).toBe('presented')
  await journey.at(on(16, 13, 2))
  expect(proposal(id).state).toBe('expired')
})

it('waits a whole week from the minute it came back when nothing briefs it again', async () => {
  const chief = superagent()
  journey = openJourney([chief, bot('docs')])
  const id = proposesIn(journey, 'docs', 'Update the setup guide')
  await journey.at(on(1, 8, 1))
  await snoozes('docs', id, on(9, 8))
  // Expiry alone, with no briefing to take it in between.
  expect(journey.goals.expireProposals(on(9, 8))).toEqual([])
  expect(journey.goals.expireProposals(on(16, 8) - 1)).toEqual([])
  expect(journey.goals.expireProposals(on(16, 8) + 1)).toMatchObject([{ id }])
})

it('counts the week again for one brought back early', async () => {
  journey = openJourney([superagent(), bot('docs')])
  const id = proposesIn(journey, 'docs', 'Update the setup guide')
  await journey.at(on(1, 8, 1))
  await snoozes('docs', id, on(20, 8))
  await journey.at(on(10, 8, 30))
  await snoozes('docs', id, null)
  expect(proposal(id)).toMatchObject({ snoozedUntil: null, presentedAt: on(10, 8, 30) })
  await journey.at(on(10, 8, 31))
  expect(proposal(id).state).toBe('presented')
})

it.each([
  ['withdrawn', (id: string) => journey.goals.resolveProposal(id, 'withdrawn')],
  ['told "less like this"', (id: string) => journey.respond(id, 'less_like_this', 'docs')],
  ['passed on', (id: string) => journey.respond(id, 'not_now', 'docs')]
])('puts nothing off through one that was %s meanwhile', async (_how, end) => {
  const { guide, guide2 } = await merged()
  await end(guide)
  await expect(snoozes('docs', guide, on(2, 9), [guide2])).rejects.toThrow(/No such open/)
  expect(proposal(guide2)).toMatchObject({ state: 'presented', snoozedUntil: null })
  expect(taught('api')).toEqual([])
  expect(journey.goals.briefedWaiting(SUPERAGENT)).toBe(3)
})

it('puts nothing off through a goal that ended', async () => {
  const { guide, guide2 } = await merged()
  const goal = journey.goals.goals('docs').find(({ title }) => title === 'docs watches')!
  await journey.call('bots.goals.archive', { botId: 'docs', goalId: goal.id })
  await expect(snoozes('docs', guide, on(2, 9), [guide2])).rejects.toThrow(/No such open/)
  expect(proposal(guide2).snoozedUntil).toBeNull()
})

it('teaches each bot whose proposal was put off, and only what a snooze says', async () => {
  const { guide, guide2 } = await merged()
  await snoozes('docs', guide, on(2, 9), [guide2])
  expect([taught('docs'), taught('api'), taught(SUPERAGENT)]).toEqual([['snooze'], ['snooze'], []])
  // Bringing it back teaches nothing.
  await snoozes('docs', guide, null, [guide2])
  expect([taught('docs'), taught('api')]).toEqual([['snooze'], ['snooze']])
  // It is no "no": the bot may still propose the same thing once this one is over.
  journey.goals.resolveProposal(guide, 'withdrawn')
  expect(() => proposesIn(journey, 'docs', 'Update the setup guide')).not.toThrow()
})

it('becomes a preference of that bot’s goal once it happened twice', async () => {
  journey = openJourney([superagent(), bot('docs'), bot('api')])
  const docs = journey.runtime.bots.list().find(({ id }) => id === 'docs')!
  const ids = ['Fix a typo', 'Fix a heading'].map((title) => proposesIn(journey, 'docs', title))
  await journey.at(on(1, 8, 1))
  await snoozes('docs', ids[0]!, on(2, 9))
  expect(await consolidateGoalFeedback(journey.runtime, docs)).toBe(0)
  await snoozes('docs', ids[1]!, on(2, 9))
  expect(await consolidateGoalFeedback(journey.runtime, docs)).toBe(1)
  expect(await goalPreferences(journey.runtime, docs)).toMatchObject([
    { goalId: proposal(ids[0]!).goalId, text: expect.stringContaining('puts off until later') }
  ])
  expect(taught('docs')).toEqual([])
})
