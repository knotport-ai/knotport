// A plan from its owner's words to their one Confirm: all of it is carried out or none of it, and only
// what its card showed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GoalPlanConfirmation, GoalPlanView } from '../../../shared/bots/bot-goal-plans'
import { GOAL_CARD_ROWS } from '../../../shared/bots/bot-goal-rollup-cards'
import { CosProposalsPlanParams } from '../../../shared/rpc-contract/chief-of-staff-params'
import SyncDatabase from '../../sqlite/sync-database'
import type { RpcContext } from '../../runtime/rpc/core'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { journeyEdges } from './goal-journey-host.test-fixture'
import {
  arranges,
  bot,
  briefingsIn,
  itemsIn,
  plansIn,
  proposesIn,
  SUPERAGENT,
  superagent
} from './goal-rollup-journey.test-fixture'

let journey: Journey
afterEach(() => journey.close())

const plans = async (params: Record<string, unknown>): Promise<string> => {
  const { planId } = await journey.call<{ planId: string }>(
    'cos.proposals.plan',
    { callerSessionId: `home-${SUPERAGENT}`, ...params },
    { kind: 'local-cli' }
  )
  return planId
}
const confirms = (
  planId: string,
  caller?: RpcCallerIdentity,
  over?: Partial<RpcContext>
): Promise<GoalPlanConfirmation> =>
  journey.call('bots.proposals.confirmPlan', { botId: SUPERAGENT, planId }, caller, over)
const reads = async (planId: string): Promise<GoalPlanView | null> =>
  (
    await journey.call<{ plan: GoalPlanView | null }>('bots.proposals.plan', {
      botId: SUPERAGENT,
      planId
    })
  ).plan
const stateOf = (id: string) => journey.goals.proposal(id)!.state
const taught = (botId: string) => journey.goals.owedFeedback(botId).map(({ kind }) => kind)
const standings = (plan: GoalPlanView | null) => plan?.lines.map(({ standing }) => standing)

async function briefed() {
  journey = openJourney([superagent(), bot('docs'), bot('api'), bot('web')])
  const ids = {
    guide: proposesIn(journey, 'docs', 'Update the setup guide'),
    query: proposesIn(journey, 'api', 'Fix the slow query'),
    menu: proposesIn(journey, 'web', 'Rework the menu')
  }
  await journey.at(on(1, 8, 1))
  return ids
}

/** With the guide from two bots, which the briefing shows as one. */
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
      rank: [ref('Update the setup guide'), ref('Fix the slow query')],
      merge: [{ keep: ref('Update the setup guide'), also: [ref('Rewrite the setup guide')] }]
    }))
  )
  await journey.at(on(1, 7, 50))
  await journey.at(on(1, 8))
  expect(briefingsIn(journey)[0]!.rows[0]!.also).toHaveLength(1)
  return ids
}

describe('one Confirm', () => {
  it('carries out every line at once, each with the bot that proposed it', async () => {
    const { guide, query, menu } = await briefed()
    const planId = await plans({ accept: [guide], notNow: [menu], snooze: [query] })
    expect(await reads(planId)).toMatchObject({ planId, standing: 'waiting', botId: SUPERAGENT })
    const { outcome, plan } = await confirms(planId)
    expect(outcome).toBe('confirmed')
    expect(plan).toMatchObject({ standing: 'confirmed' })
    expect(standings(plan)).toEqual(['applied', 'applied', 'applied'])
    expect(plan.lines.map(({ proposal }) => proposal?.state)).toEqual([
      'accepted',
      'declined',
      'presented'
    ])
    // Its item is there, so nothing says it is still starting.
    expect(plan.lines[0]!.proposal).not.toHaveProperty('start')
    expect(itemsIn(journey, 'docs')).toMatchObject([
      { title: 'Update the setup guide', status: 'working' }
    ])
    expect(journey.goals.proposal(query)!.snoozedUntil).toBe(on(2, 9))
    expect(itemsIn(journey, 'web')).toEqual([])
    expect([taught('docs'), taught('web'), taught('api')]).toEqual([
      ['accepted'],
      ['not_now'],
      ['snooze']
    ])
  })

  it('answers once, however often and from wherever it is pressed', async () => {
    const { guide, menu } = await briefed()
    const planId = await plans({ accept: [guide], notNow: [menu] })
    const pressed = await Promise.all([
      confirms(planId),
      confirms(
        planId,
        { kind: 'paired-device', deviceId: 'phone' },
        { pairedDeviceId: 'phone', callerScope: { kind: 'mobile' } }
      )
    ])
    expect(pressed.map(({ outcome }) => outcome).toSorted()).toEqual(['already', 'confirmed'])
    expect((await confirms(planId)).outcome).toBe('already')
    expect(itemsIn(journey, 'docs')).toHaveLength(1)
    expect([taught('docs'), taught('web')]).toEqual([['accepted'], ['not_now']])
  })

  it('is the owner’s alone', async () => {
    const { guide } = await briefed()
    const planId = await plans({ accept: [guide] })
    const share = { kind: 'bot-share', botId: SUPERAGENT, accountId: 'someone' } as const
    for (const refused of [
      () => confirms(planId, { kind: 'local-cli' }),
      () => confirms(planId, { kind: 'desktop' }, { callerScope: share }),
      () =>
        journey.call('bots.proposals.plan', { botId: SUPERAGENT, planId }, { kind: 'local-cli' })
    ]) {
      await expect(refused()).rejects.toThrow(/Only your owner/)
    }
    // Nor does another bot's id open it, or a field of the caller's own change it.
    await expect(
      journey.call('bots.proposals.confirmPlan', { botId: 'docs', planId })
    ).rejects.toThrow(/not kept/)
    await expect(
      journey.call('bots.proposals.confirmPlan', { botId: SUPERAGENT, planId, accept: ['p_1'] })
    ).rejects.toThrow()
    expect(stateOf(guide)).toBe('presented')
    expect((await reads(planId))?.standing).toBe('waiting')
  })
})

describe('a plan that no longer holds', () => {
  const untouched = (...ids: string[]) => {
    expect(ids.map(stateOf)).toEqual(ids.map(() => 'presented'))
    expect(['docs', 'api', 'web'].flatMap((id) => itemsIn(journey, id))).toEqual([])
  }

  it('changes nothing when one of its goals ended, and says which', async () => {
    const { guide, query } = await briefed()
    const planId = await plans({ accept: [guide, query] })
    const goal = journey.goals.goals('api').find(({ title }) => title === 'api watches')!
    await journey.call('bots.goals.archive', { botId: 'api', goalId: goal.id })
    const { outcome, plan } = await confirms(planId)
    expect(outcome).toBe('changed')
    expect(plan.standing).toBe('changed')
    expect(standings(plan)).toEqual(['waiting', 'archived'])
    // What an ended goal proposed waits for nobody.
    expect(plan.lines[1]!.proposal?.state).toBe('withdrawn')
    untouched(guide)
    expect(taught('docs')).toEqual([])
    // Nor does an answer to that one alone start anything.
    await journey.respond(query, 'accept', 'api')
    expect(stateOf(query)).toBe('withdrawn')
    untouched(guide)
  })

  const pauses = async (botId: string, status: 'paused' | 'active' = 'paused') => {
    const goal = journey.goals.goals(botId).find(({ title }) => title === `${botId} watches`)!
    await journey.call('bots.goals.update', { botId, goalId: goal.id, patch: { status } })
  }

  it('changes nothing while one of its goals is paused, and says which', async () => {
    const { guide, query } = await briefed()
    const planId = await plans({ accept: [guide, query] })
    await pauses('api')
    const { outcome, plan } = await confirms(planId)
    expect([outcome, standings(plan)]).toEqual(['changed', ['waiting', 'paused']])
    untouched(guide, query)
    // Nor is one drawn up with it, until its goal is on again.
    await expect(plans({ accept: [query] })).rejects.toThrow(new RegExp(`paused.*${query}`))
    await pauses('api', 'active')
    expect((await confirms(planId)).outcome).toBe('confirmed')
  })

  it('changes nothing while the goal of one it also answers is paused', async () => {
    const ids = await merged()
    const planId = await plans({ accept: [ids.guide] })
    await pauses('api')
    const { outcome, plan } = await confirms(planId)
    expect([outcome, standings(plan)]).toEqual(['changed', ['paused']])
    untouched(ids.guide, ids.guide2)
    await expect(plans({ accept: [ids.guide] })).rejects.toThrow(/paused/)
  })

  const onPhone = [
    { kind: 'paired-device', deviceId: 'phone' },
    { pairedDeviceId: 'phone', callerScope: { kind: 'mobile' } }
  ] as const
  const putsOffOnPhone = (botId: string, proposalId: string, until: number | null) =>
    journey.call('bots.proposals.snooze', { botId, proposalId, until }, ...onPhone)

  it('changes nothing when one was put off since, on another device', async () => {
    const { guide, query } = await briefed()
    const planId = await plans({ accept: [guide, query] })
    await putsOffOnPhone('api', query, on(3, 9))
    // It is still in the same briefing, and only what its owner decided about it is newer.
    const { outcome, plan } = await confirms(planId)
    expect([outcome, standings(plan)]).toEqual(['changed', ['waiting', 'changed']])
    untouched(guide, query)
    expect(journey.goals.proposal(query)!.snoozedUntil).toBe(on(3, 9))
    // Brought back since, it was still decided about after the plan; a new plan knows of it.
    await putsOffOnPhone('api', query, null)
    expect((await reads(planId))?.standing).toBe('changed')
    expect((await confirms(await plans({ accept: [guide, query] }))).outcome).toBe('confirmed')
  })

  it('changes nothing when one it also answers was put off since', async () => {
    const ids = await merged()
    const planId = await plans({ notNow: [ids.guide] })
    await putsOffOnPhone('api', ids.guide2, on(3, 9))
    const { outcome, plan } = await confirms(planId)
    expect([outcome, standings(plan)]).toEqual(['changed', ['changed']])
    untouched(ids.guide, ids.guide2)
  })

  it('changes nothing when one was answered since', async () => {
    const { guide, query } = await briefed()
    const planId = await plans({ accept: [guide], snooze: [query] })
    await journey.respond(query, 'not_now', 'api')
    const { outcome, plan } = await confirms(planId)
    expect([outcome, standings(plan)]).toEqual(['changed', ['waiting', 'settled']])
    untouched(guide)
    expect(journey.goals.proposal(query)).toMatchObject({ state: 'declined', snoozedUntil: null })
    expect(taught('api')).toEqual(['not_now'])
  })

  it('changes nothing when one came back in a later briefing', async () => {
    const { guide, query } = await briefed()
    await journey.call('bots.proposals.snooze', {
      botId: 'api',
      proposalId: query,
      until: on(1, 12)
    })
    const planId = await plans({ accept: [guide, query] })
    await journey.at(on(1, 13, 1))
    expect(briefingsIn(journey)[1]!.rows).toMatchObject([{ id: query }])
    const { outcome, plan } = await confirms(planId)
    expect([outcome, standings(plan)]).toEqual(['changed', ['waiting', 'changed']])
    untouched(guide, query)
  })

  it('runs out after a day, or once the time it puts something off to has come', async () => {
    const { guide, query } = await briefed()
    const day = await plans({ accept: [guide] })
    const short = await plans({ snooze: [query], snoozeUntil: on(1, 9) })
    vi.setSystemTime(on(1, 9))
    expect((await confirms(short)).outcome).toBe('expired')
    expect((await reads(day))?.standing).toBe('waiting')
    vi.setSystemTime(on(2, 8, 2))
    expect((await confirms(day)).outcome).toBe('expired')
    untouched(guide, query)
    expect(journey.goals.proposal(query)!.snoozedUntil).toBeNull()
  })

  it('is refused when nobody keeps it', async () => {
    await briefed()
    await expect(confirms('pl_unknown')).rejects.toThrow(/not kept/)
    expect(await reads('pl_unknown')).toBeNull()
  })
})

describe('what a line reaches', () => {
  it('names every other bot’s proposal it answers, and answers those with it', async () => {
    const ids = await merged()
    const planId = await plans({ notNow: [ids.guide], snooze: [ids.query] })
    expect(plansIn(journey)[0]!.actions).toMatchObject([
      {
        id: ids.guide,
        botName: 'Docs',
        also: [{ id: ids.guide2, botName: 'Api', title: 'Rewrite the setup guide' }]
      },
      { id: ids.query }
    ])
    expect(journey.cards().at(-1)!.body.text).toContain(
      'Not now: Update the setup guide (Docs) + Rewrite the setup guide (Api)'
    )
    expect((await reads(planId))?.lines[0]!.also).toEqual([
      { id: ids.guide2, botId: 'api', title: 'Rewrite the setup guide' }
    ])
    await confirms(planId)
    expect([stateOf(ids.guide), stateOf(ids.guide2)]).toEqual(['declined', 'declined'])
    expect([taught('docs'), taught('api').toSorted()]).toEqual([['not_now'], ['not_now', 'snooze']])
  })

  it('changes nothing when one it names was answered by itself', async () => {
    const ids = await merged()
    const planId = await plans({ accept: [ids.guide] })
    await journey.respond(ids.guide2, 'less_like_this', 'api')
    const { outcome, plan } = await confirms(planId)
    expect([outcome, standings(plan)]).toEqual(['changed', ['changed']])
    expect(stateOf(ids.guide)).toBe('presented')
    expect(itemsIn(journey, 'docs')).toEqual([])
  })
})

describe('drawing one up', () => {
  it('takes no more than its card can list, whichever answers they are', () => {
    const ids = (count: number, from: string) =>
      Array.from({ length: count }, (_, index) => `${from}${index}`)
    const asked = (snooze: number) =>
      CosProposalsPlanParams.safeParse({
        accept: ids(30, 'a'),
        notNow: ids(20, 'n'),
        snooze: ids(snooze, 's')
      }).success
    expect([asked(GOAL_CARD_ROWS - 50), asked(GOAL_CARD_ROWS - 49)]).toEqual([true, false])
    journey = openJourney([superagent()])
    const over = ids(GOAL_CARD_ROWS + 1, 'p').map((id) => ({ id, action: 'accept' as const }))
    expect(journey.goals.drawPlan(SUPERAGENT, 'home-chief', over, null)).toMatchObject({
      ok: false,
      refusal: expect.stringContaining(String(GOAL_CARD_ROWS))
    })
  })

  it('keeps none its chat would not show', async () => {
    const { guide } = await briefed()
    journeyEdges.chatsTake = false
    await expect(plans({ accept: [guide] })).rejects.toThrow(/could not take the card/)
    const db = new SyncDatabase(journey.paths.goals)
    expect(db.prepare('SELECT COUNT(*) AS kept FROM goal_plans').get()).toEqual({ kept: 0 })
    db.close()
  })
})
