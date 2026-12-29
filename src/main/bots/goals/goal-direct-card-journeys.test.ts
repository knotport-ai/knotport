// The card a bot writes in its own chat when no briefing shows its proposals: owed until the chat has
// it, and never twice.
import { afterEach, expect, it } from 'vitest'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { journeyEdges } from './goal-journey-host.test-fixture'
import { bot, proposesIn, superagent } from './goal-rollup-journey.test-fixture'

let journey: Journey
afterEach(() => journey.close())

const cards = () => journey.cards().filter(({ body }) => 'goalDigest' in body)

it('is written on the next minute its chat takes one, with its one alert', async () => {
  journey = openJourney([bot('docs')])
  const id = proposesIn(journey, 'docs', 'Update the setup guide')
  journeyEdges.chatsTake = false
  await journey.at(on(1, 8, 1))
  // The item asks already; only its card and alert are owed.
  expect(journey.needsYou('docs')).toBe(1)
  expect([cards(), journey.notices]).toEqual([[], []])
  await journey.at(on(1, 8, 2))
  expect(journey.goals.botsWithUnsentDigests()).toEqual(['docs'])

  journeyEdges.chatsTake = true
  await journey.at(on(1, 8, 3))
  expect(cards()).toMatchObject([
    { sessionId: 'home-docs', body: { goalDigest: { proposals: [{ id }] } } }
  ])
  expect(journey.notices).toHaveLength(1)
  await journey.until(on(1, 9))
  expect(cards()).toHaveLength(1)
  expect(journey.notices).toHaveLength(1)
  expect(journey.goals.botsWithUnsentDigests()).toEqual([])
})

it('is still owed when what a briefing held comes back to a chat that takes nothing', async () => {
  const chief = superagent()
  journey = openJourney([chief, bot('docs')])
  proposesIn(journey, 'docs', 'Update the setup guide')
  await journey.at(on(1, 8, 1))
  chief.paused = true
  journeyEdges.chatsTake = false
  await journey.at(on(1, 9))
  await journey.at(on(1, 9, 1))
  expect(journey.needsYou('docs')).toBe(1)
  expect(cards()).toEqual([])
  journeyEdges.chatsTake = true
  await journey.at(on(1, 9, 2))
  expect(cards()).toMatchObject([{ sessionId: 'home-docs' }])
})

it('is written for a goal that was paused meanwhile, and not at all once nothing waits', async () => {
  journey = openJourney([bot('docs')])
  const id = proposesIn(journey, 'docs', 'Update the setup guide')
  journeyEdges.chatsTake = false
  await journey.at(on(1, 8, 1))
  journey.goals.goals('docs').forEach(({ id: goalId }) => {
    journey.goals.updateGoal('docs', goalId, { status: 'paused' })
  })
  await journey.respond(id, 'not_now', 'docs')
  journeyEdges.chatsTake = true
  await journey.at(on(1, 8, 3))
  expect(cards()).toEqual([])
  expect(journey.goals.botsWithUnsentDigests()).toEqual([])
})
