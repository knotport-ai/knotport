// A plan is one yes to several pieces of work, each started after it. What did not start says so on its line
// until it does, however often the plan is read or confirmed again.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotFailureCode } from '../../../shared/bots/bot-failure-copy'
import type { GoalPlanConfirmation, GoalPlanView } from '../../../shared/bots/bot-goal-plans'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { journeyEdges } from './goal-journey-host.test-fixture'
import {
  bot,
  itemsIn,
  proposesIn,
  suggestsIn,
  SUPERAGENT,
  superagent,
  worksOn
} from './goal-rollup-journey.test-fixture'

let journey: Journey
afterEach(() => {
  vi.restoreAllMocks()
  journey.close()
})

const ISSUE = 'https://github.com/acme/sync/issues/15'

/** A plan that says yes to one of Api's and one of Docs', and what each line says. */
async function planned(): Promise<{ api: string; docs: string; planId: string }> {
  journey = openJourney([superagent(), bot('api'), bot('docs')])
  await journey.minute()
  const api = proposesIn(journey, 'api', 'Fix the slow query')
  const docs = proposesIn(journey, 'docs', 'Fix a typo')
  await journey.at(on(1, 8, 1))
  const { planId } = await journey.call<{ planId: string }>(
    'cos.proposals.plan',
    { callerSessionId: `home-${SUPERAGENT}`, accept: [api, docs] },
    { kind: 'local-cli' }
  )
  return { api, docs, planId }
}
const confirms = (planId: string): Promise<GoalPlanConfirmation> =>
  journey.call('bots.proposals.confirmPlan', { botId: SUPERAGENT, planId })
const says = async (planId: string) => {
  const { plan } = await journey.call<{ plan: GoalPlanView }>('bots.proposals.plan', {
    botId: SUPERAGENT,
    planId
  })
  return plan.lines.map(({ id, standing, proposal }) => [id, standing, proposal?.state])
}
const accepts = async (id: string, botId: string): Promise<void> => {
  await journey.call('bots.proposals.respond', { botId, proposalId: id, response: 'accept' })
  await journey.settle()
}
/** Runs `change` once the plan's answers are stored, before anything is started for them. */
function onceAnswered(change: () => Promise<void> | void): void {
  const { confirmPlan } = journey.runtime.goals
  Object.assign(journey.runtime.goals, {
    confirmPlan: async (...asked: Parameters<typeof confirmPlan>) => {
      const outcome = await confirmPlan(...asked)
      await change()
      return outcome
    }
  })
}

describe('a plan of which one part can’t start', () => {
  /** Docs is paused in the moment after the owner's Confirm. */
  async function half() {
    const plan = await planned()
    onceAnswered(() => journey.changeBot('docs', { paused: true }))
    await expect(confirms(plan.planId)).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalBotPaused', params: { bot: 'Docs' } } }
    })
    await journey.settle()
    return plan
  }

  it('starts the rest, says which part did not, and keeps saying so', async () => {
    const { api, docs, planId } = await half()
    expect(itemsIn(journey, 'api')).toMatchObject([{ status: 'working' }])
    expect(itemsIn(journey, 'docs')).toEqual([])
    const stands = [
      [api, 'applied', 'accepted'],
      [docs, 'unstarted', 'presented']
    ]
    expect(await says(planId)).toEqual(stands)
    // Confirmed again, it does nothing more, and does not say that all of it began.
    const again = await confirms(planId)
    expect(again.outcome).toBe('already')
    expect(again.plan.lines.map(({ standing }) => standing)).toEqual(['applied', 'unstarted'])
    expect(await says(planId)).toEqual(stands)
    expect(itemsIn(journey, 'docs')).toEqual([])
  })

  it('says it started once its owner starts that part by itself', async () => {
    const { api, docs, planId } = await half()
    await journey.changeBot('docs', { paused: false })
    await accepts(docs, 'docs')
    expect(itemsIn(journey, 'docs')).toMatchObject([{ status: 'working' }])
    expect(await says(planId)).toEqual([
      [api, 'applied', 'accepted'],
      [docs, 'applied', 'accepted']
    ])
  })

  it('still says so of a part its owner then passes on', async () => {
    const { docs, planId } = await half()
    await journey.call('bots.proposals.respond', {
      botId: 'docs',
      proposalId: docs,
      response: 'not_now'
    })
    expect((await says(planId))[1]).toEqual([docs, 'unstarted', 'declined'])
  })
})

it('says a part is still to start until it has, when the write of its item failed', async () => {
  const { api, docs, planId } = await planned()
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { startFor } = journey.items
  vi.spyOn(journey.items, 'startFor').mockImplementation((...start) => {
    if (start[0].botId === 'docs') {
      throw new Error('SQLITE_FULL')
    }
    return startFor.apply(journey.items, start)
  })
  expect((await confirms(planId)).plan.lines.map(({ standing }) => standing)).toEqual([
    'applied',
    'unstarted'
  ])
  vi.mocked(journey.items.startFor).mockRestore()
  // The minute that finishes owed starts makes it, and the plan says so from then on.
  await journey.at(on(1, 8, 2))
  expect(itemsIn(journey, 'docs')).toMatchObject([{ status: 'working' }])
  expect(await says(planId)).toEqual([
    [api, 'applied', 'accepted'],
    [docs, 'applied', 'accepted']
  ])
  warned.mockRestore()
})

it('never says that what something else took up in that moment was started', async () => {
  journey = openJourney([superagent(), bot('api'), bot('docs')])
  await journey.minute()
  await suggestsIn(journey, 'api', { title: 'Fix the lease', link: ISSUE })
  proposesIn(journey, 'docs', 'Fix a typo')
  await journey.at(on(1, 8, 1))
  const { id } = journey.goals.listProposals('api', { states: ['presented'] })[0]!
  const { planId } = await journey.call<{ planId: string }>(
    'cos.proposals.plan',
    { callerSessionId: `home-${SUPERAGENT}`, accept: [id] },
    { kind: 'local-cli' }
  )
  onceAnswered(
    () => void worksOn(journey, 'docs', 'Fix the lost lease', [{ kind: 'url', ref: ISSUE }])
  )
  await confirms(planId)
  expect(await says(planId)).toEqual([[id, 'unstarted', 'withdrawn']])
  expect(itemsIn(journey, 'api')).toEqual([])
})

describe('the Home Chat work would start in', () => {
  /** What a bot proposes to do itself, and what the Superagent hands it. */
  async function asked(by: 'itself' | 'the Superagent'): Promise<{ id: string; botId: string }> {
    journey = openJourney([superagent(), bot('sync')])
    await journey.minute()
    const botId = by === 'itself' ? 'sync' : SUPERAGENT
    const assign = by === 'itself' ? {} : { assign: 'Sync' }
    await suggestsIn(journey, botId, { title: 'Fix the lease', link: ISSUE, ...assign })
    await journey.at(on(1, 8, 1))
    const [proposal] = journey.goals.listProposals(botId, { states: ['presented'] })
    return { id: proposal!.id, botId }
  }
  /** Runs `change` once its Home Chat was looked up, before anything is written. */
  function onceLookedUp(change: () => void): void {
    journeyEdges.homeOpened = async () => {
      journeyEdges.homeOpened = async () => {}
      change()
    }
  }

  const CHANGES: [string, BotFailureCode, () => void][] = [
    ['is gone', 'proposalBotNoHome', () => void journeyEdges.homes.set('sync', null)],
    ['is another by then', 'proposalHomeMoved', () => void journeyEdges.homes.set('sync', 'home-2')]
  ]

  describe.each(['itself', 'the Superagent'] as const)('for what %s proposed', (by) => {
    it.each(CHANGES)('starts nothing when it %s', async (_how, code, change) => {
      const { id, botId } = await asked(by)
      onceLookedUp(change)
      await expect(accepts(id, botId)).rejects.toMatchObject({
        data: { botFailure: { code, params: { bot: 'Sync' } } }
      })
      expect(itemsIn(journey, 'sync')).toEqual([])
      expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', startOwed: false })
      expect(journey.goals.owedFeedback(botId)).toEqual([])
      // Said yes to again, it starts in the Home Chat there is now.
      journeyEdges.homes.set('sync', 'home-3')
      await accepts(id, botId)
      expect(itemsIn(journey, 'sync')).toMatchObject([{ status: 'working', chatId: 'home-3' }])
    })
  })
})
