// What a bot reads of its own proposals once other bots had to do with them. Its owner sees which bot and which
// item, and every address; a bot that may not read the others' work sees what it said itself.
import { afterEach, expect, it } from 'vitest'
import type { BotGoalDetail, GoalProposalView } from '../../../shared/bots/bot-goal-views'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { runFailed } from './goal-journey-github.test-fixture'
import {
  bot,
  itemsIn,
  suggestsIn,
  SUPERAGENT,
  superagent,
  worksOn
} from './goal-rollup-journey.test-fixture'
import { foundIn, proposalInput } from './goal-store.test-fixture'
import { targetOfLink } from './goal-target'

const TESTS = ['settings window > opens at the saved size']
const FIXES = 'Fix the window size test'
const LOCAL = { kind: 'local-cli' } as const

let journey: Journey
afterEach(() => journey.close())

async function opened(): Promise<void> {
  journey = openJourney([superagent(), bot('ci'), bot('web')])
  await journey.minute()
}
/** The same goal and proposal, by both commands that show them. */
async function shown(botId: string, id: string, own: boolean): Promise<GoalProposalView[]> {
  const { goalId } = journey.goals.proposal(id)!
  const who = own ? { callerSessionId: `home-${botId}` } : { botId }
  const [detail, list] = await Promise.all([
    journey.call<BotGoalDetail>('bots.goals.show', { ...who, goalId }, own ? LOCAL : undefined),
    journey.call<{ proposals: GoalProposalView[] }>(
      'bots.proposals.list',
      { ...who, ids: [id] },
      own ? LOCAL : undefined
    )
  ])
  return [...detail.proposals.filter((proposal) => proposal.id === id), ...list.proposals]
}

/** A failure one bot brought and another came upon in a run of its own. */
async function seenByTwo(first: string, second: string) {
  const mine = runFailed('acme/api', 7, { tests: TESTS })
  const theirs = runFailed('acme/api', 8, { tests: TESTS })
  await suggestsIn(journey, first, { title: FIXES, link: mine })
  await suggestsIn(journey, second, { title: 'Look into the red run', link: theirs }).catch(
    () => undefined
  )
  return { id: journey.goals.listProposals(first)[0]!.id, mine, theirs }
}

it('shows a bot only the addresses it gave itself, and its owner all of them', async () => {
  await opened()
  const { id, mine, theirs } = await seenByTwo('ci', 'web')
  expect((await shown('ci', id, false)).map(({ links }) => links)).toEqual([
    [mine, theirs],
    [mine, theirs]
  ])
  const own = await shown('ci', id, true)
  expect(own.map(({ links }) => links)).toEqual([[mine], [mine]])
  expect(JSON.stringify(own)).not.toMatch(/othersLinks|web|runs\/8/)
  // Once it comes upon that run itself, the address is its own as well.
  await suggestsIn(journey, 'ci', { title: FIXES, link: theirs })
  const [now] = await shown('ci', journey.goals.listProposals('ci')[0]!.id, true)
  expect(now!.links!.toSorted()).toEqual([mine, theirs])
})

it('answers a draft of what it proposed already with only the addresses it gave itself', async () => {
  await opened()
  const { id, mine } = await seenByTwo('ci', 'web')
  const { goalId } = journey.goals.proposal(id)!
  const finding = foundIn(journey.goals, journey.goals.goal(goalId)!, { key: 'run 7', url: mine })
  const { proposal } = await journey.call<{ proposal: GoalProposalView }>(
    'bots.proposals.draft',
    { callerSessionId: 'home-ci', ...proposalInput(goalId, [finding], { title: FIXES }) },
    LOCAL
  )
  expect(proposal).toMatchObject({ id, links: [mine] })
  expect(proposal).not.toHaveProperty('mergedInto')
})

it('shows a bot nothing that came with another’s proposal, once that ended for its own', async () => {
  await opened()
  const mine = 'https://github.com/acme/api/pull/12'
  const theirs = 'https://github.com/acme/api/pull/120'
  await suggestsIn(journey, 'ci', { title: FIXES, link: mine })
  await suggestsIn(journey, 'web', { title: FIXES, link: theirs })
  // As a race left them: both are about one thing.
  journey.goals['db']
    .prepare("UPDATE goal_proposals SET scope_key = ?, state = 'presented', presented_at = ?")
    .run(targetOfLink(mine), on(1, 7))
  const { id } = journey.goals.listProposals('ci')[0]!
  await journey.call('bots.proposals.respond', { botId: 'ci', proposalId: id, response: 'accept' })
  await journey.at(on(1, 8, 1))
  expect(journey.goals.listProposals('web')).toMatchObject([{ state: 'withdrawn' }])
  expect((await shown('ci', id, false)).map(({ links }) => links)).toEqual([
    [mine, theirs],
    [mine, theirs]
  ])
  expect((await shown('ci', id, true)).map(({ links }) => links)).toEqual([[mine], [mine]])
})

it('shows the Superagent all of its own, whoever saw them', async () => {
  await opened()
  const { id, mine, theirs } = await seenByTwo(SUPERAGENT, 'web')
  expect((await shown(SUPERAGENT, id, true)).map(({ links }) => links)).toEqual([
    [mine, theirs],
    [mine, theirs]
  ])
})

it('puts on the item a yes starts only what its own bot saw', async () => {
  await opened()
  const { id, mine } = await seenByTwo('ci', 'web')
  await journey.at(on(1, 8, 1))
  await journey.call('bots.proposals.respond', { botId: 'ci', proposalId: id, response: 'accept' })
  const [item] = itemsIn(journey, 'ci')
  expect(item).toMatchObject({ status: 'working' })
  expect(journey.items.links(item!.uid).map(({ ref }) => ref)).toEqual([mine])
})

it('tells a bot that something covers its work, and only its owner what', async () => {
  await opened()
  const { id, theirs } = await seenByTwo('ci', 'web')
  await journey.at(on(1, 8, 1))
  const item = worksOn(journey, 'web', FIXES, [{ kind: 'url', ref: theirs }])
  await journey.call('bots.proposals.respond', { botId: 'ci', proposalId: id, response: 'accept' })
  const [ended, listed] = await shown('ci', id, false)
  const coveredBy = { itemUid: item.uid, botId: 'web' }
  expect([ended, listed]).toMatchObject([
    { state: 'withdrawn', coveredBy },
    { state: 'withdrawn', coveredBy }
  ])
  for (const own of await shown('ci', id, true)) {
    expect(own).toMatchObject({ state: 'withdrawn' })
    expect(own).not.toHaveProperty('coveredBy')
    expect(own).not.toHaveProperty('mergedInto')
    expect(JSON.stringify(own)).not.toContain(item.uid)
  }
})
