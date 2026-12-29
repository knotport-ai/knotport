// A goal that ends takes what it proposed with it, wherever that waited: nothing asks its owner for
// something they already ended, whichever way the proposals travel afterwards.
import { afterEach, expect, it, vi } from 'vitest'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  bot,
  briefingsIn,
  itemsIn,
  proposesIn,
  superagent
} from './goal-rollup-journey.test-fixture'

let journey: Journey
afterEach(() => {
  vi.restoreAllMocks()
  journey.close()
})

const ends = async (botId: string) => {
  const goal = journey.goals.goals(botId).find(({ title }) => title === `${botId} watches`)!
  await journey.call('bots.goals.archive', { botId, goalId: goal.id })
}
const stateOf = (id: string) => journey.goals.proposal(id)!.state

it('is not brought back to its bot when the Superagent stops', async () => {
  const chief = superagent()
  journey = openJourney([chief, bot('docs'), bot('api')])
  const guide = proposesIn(journey, 'docs', 'Update the setup guide')
  const query = proposesIn(journey, 'api', 'Fix the slow query')
  await journey.at(on(1, 8, 1))
  await ends('docs')
  expect([stateOf(guide), stateOf(query)]).toEqual(['withdrawn', 'presented'])
  chief.paused = true
  await journey.until(on(1, 13))
  await journey.until(on(2, 9))
  expect(itemsIn(journey, 'docs')).toEqual([])
  expect([journey.needsYou('docs'), journey.needsYou('api')]).toEqual([0, 1])
  expect(stateOf(guide)).toBe('withdrawn')
})

it('is not brought back though the file still says that it waits', async () => {
  const chief = superagent()
  journey = openJourney([chief, bot('docs')])
  const guide = proposesIn(journey, 'docs', 'Update the setup guide')
  const link = proposesIn(journey, 'docs', 'Fix the dead link', 'digest', 'Broken links')
  await journey.at(on(1, 8, 1))
  // As a Knotport that did not end them yet left it.
  vi.spyOn(journey.goals['proposals'], 'endWithGoals').mockImplementation(() => {})
  await ends('docs')
  expect(stateOf(guide)).toBe('presented')
  chief.paused = true
  await journey.until(on(1, 13))
  // What another goal of the same bot proposed is, by itself.
  expect(itemsIn(journey, 'docs')).toMatchObject([{ title: 'Fix the dead link' }])
  expect(journey.goals.proposal(link)).toMatchObject({ state: 'presented', rollupId: null })
  expect(journey.goals.proposal(guide)).toMatchObject({ state: 'presented', itemUid: null })
})

it('closes the item that asked for it, in a bot’s own chat', async () => {
  journey = openJourney([bot('docs')])
  const guide = proposesIn(journey, 'docs', 'Update the setup guide')
  await journey.at(on(1, 8, 1))
  expect(journey.needsYou('docs')).toBe(1)
  await ends('docs')
  expect(stateOf(guide)).toBe('withdrawn')
  expect(itemsIn(journey, 'docs')).toMatchObject([{ status: 'canceled' }])
  await journey.until(on(2, 9))
  expect(journey.needsYou('docs')).toBe(0)
})

it('is not in the next briefing, nor back on the item one was taking it from', async () => {
  const chief = superagent({ paused: true })
  journey = openJourney([chief, bot('docs'), bot('api')])
  const guide = proposesIn(journey, 'docs', 'Update the setup guide')
  proposesIn(journey, 'api', 'Fix the slow query')
  await journey.at(on(1, 8, 1))
  const [asked] = itemsIn(journey, 'docs')
  chief.paused = false
  const { goals } = journey.runtime
  const open = goals.openRollup
  Object.assign(goals, {
    openRollup: async (...opening: Parameters<typeof open>) => {
      const made = await open(...opening)
      // Its owner ends the goal and writes on the item, just as the briefing takes it.
      await journey.goals.updateGoal(
        'docs',
        journey.goals.proposal(guide)!.goalId,
        { status: 'archived' },
        Date.now()
      )
      const owner = { kind: 'owner' } as const
      journey.items.ownerComment(
        asked!.uid,
        'Which one?',
        owner,
        [],
        undefined,
        'r',
        undefined,
        true
      )
      return made
    }
  })
  await journey.at(on(1, 9))
  await journey.until(on(1, 13, 5))
  expect(stateOf(guide)).toBe('withdrawn')
  expect(journey.goals.proposal(guide)).toMatchObject({ itemUid: null, retireOwed: false })
  expect(journey.items.get(asked!.uid)!.status).toBe('canceled')
  expect(journey.needsYou('docs')).toBe(0)
  expect(briefingsIn(journey)).toHaveLength(1)
})
