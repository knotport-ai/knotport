import { afterEach, expect, it } from 'vitest'
import { goalHostAdapters } from './goal-host-adapters'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { bot, itemsIn, proposesIn, superagent } from './goal-rollup-journey.test-fixture'
import { foundIn, proposalInput } from './goal-store.test-fixture'

let journey: Journey
afterEach(() => journey.close())

/** What the items source would tell docs' goals of since `watermark`. */
const news = async (watermark: string) => {
  const probe = goalHostAdapters(journey.runtime).items
  const scope = { botId: 'docs', signal: new AbortController().signal }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this source reads only the bot of its scope.
  const { facts } = await probe.poll({}, watermark, scope as never)
  return facts.map(({ summary }) => summary)
}

it('knows an item a goal brought, however many proposals its bot has made since', async () => {
  const chief = superagent({ paused: true })
  journey = openJourney([chief, bot('docs')])
  const carried = proposesIn(journey, 'docs', 'Update the setup guide')
  const moved = proposesIn(journey, 'docs', 'Fix a typo')
  await journey.at(on(1, 8, 1))
  const uidOf = (id: string) => journey.goals.proposal(id)!.itemUid!
  const [uid, retired] = [uidOf(carried), uidOf(moved)]
  // One item is let go for a briefing. Its owner is talking on the other, so it stays.
  journey.items.ownerComment(uid, 'Which?', { kind: 'owner' }, [], undefined, 'r', undefined, true)
  chief.paused = false
  await journey.at(on(1, 9))
  expect(journey.goals.proposal(moved)!.retiredItemUid).toBe(retired)

  // Every one of these outranks both.
  const goal = journey.goals.goals('docs').find(({ title }) => title === 'docs watches')!
  const strong = foundIn(journey.goals, goal, { key: 'strong', weight: 3 }, on(1, 9))
  for (let made = 0; made < 520; made += 1) {
    const input = proposalInput(goal.id, [strong], { title: `Idea ${made}`, actionKind: 'suggest' })
    journey.goals.draftProposal('docs', input)
    const { id } = journey.goals.readyForDigest('docs')[0]!
    journey.goals.resolveProposal(id, 'withdrawn')
  }
  expect(journey.goals.listProposals('docs', { limit: 500 }).map(({ id }) => id)).not.toContain(
    carried
  )

  const before = String(journey.items.latestEventId('docs'))
  const actor = { kind: 'bot', botId: 'docs', chatId: 'home-docs' } as const
  journey.items.comment(uid, 'The one for new people.', actor)
  journey.items.comment(retired, 'Found one more.', actor)
  journey.items.add(
    {
      uid: 'own',
      ownerBotId: 'docs',
      chatId: 'home-docs',
      source: { kind: 'home', title: null },
      title: 'Rename the glossary',
      status: 'planned',
      links: []
    },
    actor
  )
  expect(itemsIn(journey, 'docs')).toHaveLength(3)
  expect(await news(before)).toEqual([expect.stringContaining('Rename the glossary')])
})
