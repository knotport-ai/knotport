// A goal that ends takes what it proposed with it, wherever that waited: nothing asks its owner for
// something they already ended, whichever way the proposals travel afterwards.
import { afterEach, describe, expect, it, vi } from 'vitest'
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

describe('an item its owner acted on', () => {
  const asks = async (...ids: string[]) => {
    journey = openJourney(ids.map((id) => bot(id)))
    proposesIn(journey, ids[0]!, 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    return itemsIn(journey, ids[0]!)[0]!
  }
  const owner = { kind: 'owner' } as const
  const said = (uid: string) =>
    journey.items
      .events(uid, 0, 100)
      .filter(({ kind, actor }) => kind === 'commented' && actor.kind === 'knotport')
      .map(({ data }) => data.text)
  const STAYS = 'The goal this came from has ended. You acted on this item, so it stays open.'

  it.each([
    [
      'wrote on',
      (uid: string) =>
        journey.call('bots.items.owner.comment', { item: uid, text: 'Which guide?' }),
      { status: 'working' },
      []
    ],
    [
      'left a note on',
      (uid: string) =>
        journey.items.ownerComment(uid, 'Ask me later', owner, [], undefined, 'r', undefined, true),
      { status: 'needs_you' },
      [STAYS]
    ],
    [
      'put off',
      (uid: string) =>
        journey.items.ownerSnooze(
          {
            items: [{ uid, othersLastEventId: journey.items.events(uid, 0, 100).at(-1)!.id }],
            until: on(5, 9)
          },
          owner,
          on(1, 9)
        ),
      { status: 'needs_you' },
      [STAYS]
    ]
  ])('stays when they end its goal: one they %s', async (_what, acts, stands, notes) => {
    const { uid } = await asks('docs')
    const { id } = journey.goals.proposalsOfItems([uid])[0]!
    await acts(uid)
    await journey.settle()
    const before = await journey.mailOf(uid)
    await ends('docs')
    await journey.until(on(2, 9))
    // The goal is over all the same, and what it proposed with it.
    expect(journey.goals.goals('docs').map(({ title }) => title)).not.toContain('docs watches')
    expect(journey.goals.proposal(id)).toMatchObject({
      state: 'withdrawn',
      itemUid: null,
      retireOwed: false
    })
    expect(journey.items.get(uid)).toMatchObject(stands)
    expect(said(uid)).toEqual(notes)
    expect(await journey.mailOf(uid)).toEqual(before)
  })
})

it('is not in the next briefing, nor taken from an item its owner wrote on as it was made', async () => {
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
        on(1, 8, 5)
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
  // What they wrote on is theirs, and is all that is left of it.
  expect(journey.items.get(asked!.uid)!.status).toBe('needs_you')
  expect(journey.needsYou('docs')).toBe(1)
  expect(briefingsIn(journey)).toHaveLength(1)
})
