// Whether two pieces of work are one is decided once, and the same way everywhere they meet: in a look, in a
// briefing, in a plan and at each yes. What is not proved to be one stays in front of its owner to the end.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BesideConfirmations } from '../../../shared/bots/bot-beside-confirm'
import type { GoalPlanConfirmation } from '../../../shared/bots/bot-goal-plans'
import type { GoalProposalView } from '../../../shared/bots/bot-goal-views'
import type { GoalWorkKind } from '../../../shared/bots/bot-goals'
import type { Suggestion } from '../../../shared/bots/bot-look-around'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  bot,
  briefingsIn,
  itemsIn,
  looksIn,
  ownersDevice,
  proposesIn,
  startsIn,
  suggestsIn,
  SUPERAGENT,
  superagent,
  upNextOf,
  worksOn
} from './goal-rollup-journey.test-fixture'

let journey: Journey
let device: BesideConfirmations
beforeEach(() => {
  device = ownersDevice()
})
afterEach(() => journey.close())

const PULL = 'https://github.com/acme/api/pull/12'
const ISSUE = 'https://github.com/acme/sync/issues/15'

async function opened(...ids: string[]): Promise<void> {
  journey = openJourney([superagent(), ...ids.map((id) => bot(id))])
  await journey.minute()
}
const accepts = async (id: string, botId: string): Promise<boolean> => {
  const { handled } = await device.sayYes([id], (confirm) =>
    journey.call<{ handled: boolean; proposal: GoalProposalView }>('bots.proposals.respond', {
      botId,
      proposalId: id,
      response: 'accept',
      ...confirm
    })
  )
  await journey.settle()
  return !handled
}
const plans = async (accept: string[]): Promise<string> =>
  (
    await journey.call<{ planId: string }>(
      'cos.proposals.plan',
      { callerSessionId: `home-${SUPERAGENT}`, accept },
      { kind: 'local-cli' }
    )
  ).planId
const confirms = async (planId: string): Promise<GoalPlanConfirmation> => {
  try {
    return await device.sayYes([planId], (confirm) =>
      journey.call('bots.proposals.confirmPlan', { botId: SUPERAGENT, planId, ...confirm })
    )
  } finally {
    await journey.settle()
  }
}
const waiting = (botId: string) =>
  journey.goals.listProposals(botId, { states: ['candidate', 'queued', 'presented'] })
const working = (botId: string): string[] =>
  itemsIn(journey, botId)
    .filter(({ status }) => status === 'working')
    .map(({ title }) => title)
    .toSorted()
const asksFirst = (title: string) => ({
  data: { botFailure: { code: 'proposalBeside', params: { title } } }
})

type Pair = { title: string; workKind?: GoalWorkKind }
/** Two things one look brings of one pull request, which nothing proves to be the same. */
const PAIRS: [string, Pair, Pair][] = [
  ['neither says what kind of work it is', { title: 'Look at #12' }, { title: 'See to #12' }],
  [
    'they are in a language nothing reads a kind from',
    { title: '\u770b\u4e00\u4e0b #12' },
    { title: '\u5904\u7406 #12' }
  ],
  ['only one says what kind it is', { title: 'Review #12' }, { title: 'See to #12' }],
  [
    'one is to review it and the other to fix it',
    { title: 'Look at #12', workKind: 'review' },
    { title: 'Look at #12', workKind: 'change' }
  ],
  [
    'one is to fix it and the other to answer on it, in another language',
    { title: '\u5904\u7406 #12', workKind: 'change' },
    { title: '\u5904\u7406 #12', workKind: 'reply' }
  ]
]

describe.each(PAIRS)('two suggestions of one look, when %s', (_when, one, other) => {
  const proved = one.workKind !== undefined

  /** Both suggested in one look, and both rows of one briefing. */
  async function brought(): Promise<[string, string]> {
    await opened('api')
    const says = looksIn(journey, 'api')
    await says({ ...one, link: PULL })
    await says({ ...other, link: PULL })
    expect(upNextOf(journey, 'api')).toHaveLength(2)
    await journey.at(on(1, 8, 1))
    const [briefing] = briefingsIn(journey)
    expect(briefing!.rows.map(({ also }) => also)).toEqual([undefined, undefined])
    const [first, second] = waiting('api').map(({ id }) => id)
    return [first!, second!]
  }
  const both = [one.title, other.title].toSorted()

  it('are two items once both cards are said yes to', async () => {
    const [first, second] = await brought()
    expect(await accepts(first, 'api')).toBe(true)
    const { title } = itemsIn(journey, 'api')[0]!
    if (!proved) {
      // Told once what is open there, and asked again, their owner means it.
      await expect(accepts(second, 'api')).rejects.toMatchObject(asksFirst(title))
      expect(journey.goals.proposal(second)).toMatchObject({ state: 'presented' })
      expect(working('api')).toEqual([title])
    }
    expect(await accepts(second, 'api')).toBe(true)
    expect(working('api')).toEqual(both)
  })

  it('are two items of one plan, which shows both', async () => {
    const [first, second] = await brought()
    const { outcome, plan } = await confirms(await plans([first, second]))
    expect(outcome).toBe('confirmed')
    expect(plan.lines.map(({ standing }) => standing)).toEqual(['applied', 'applied'])
    expect(working('api')).toEqual(both)
  })

  it('are two items started from Up next', async () => {
    await brought()
    const [first, second] = upNextOf(journey, 'api')
    const starts = (shown: Suggestion) =>
      device.sayYes([shown.id], (confirm) => startsIn(journey, 'api', shown, confirm))
    expect(await starts(first!)).toMatchObject({ botId: 'api' })
    if (!proved) {
      await expect(starts(second!)).rejects.toMatchObject(asksFirst(first!.title))
      expect(upNextOf(journey, 'api').map(({ id }) => id)).toEqual([second!.id])
    }
    const { started } = await starts(second!)
    expect(started).not.toHaveProperty('covered')
    expect(working('api')).toEqual(both)
  })
})

describe('one thing handed to two bots by name', () => {
  const said = (assign: string) => ({ title: 'Fix the lease', link: ISSUE, assign })

  async function handed(): Promise<[string, string]> {
    await opened('api', 'docs')
    const says = looksIn(journey, SUPERAGENT)
    await says(said('Api'))
    await says(said('Docs'))
    await journey.at(on(1, 8, 1))
    expect(briefingsIn(journey)[0]!.rows).toHaveLength(2)
    const of = (botId: string) =>
      waiting(SUPERAGENT).find(({ assigneeBotId }) => assigneeBotId === botId)!.id
    return [of('api'), of('docs')]
  }

  it('is started by each of them, card by card', async () => {
    const [api, docs] = await handed()
    expect([await accepts(api, SUPERAGENT), await accepts(docs, SUPERAGENT)]).toEqual([true, true])
    expect([working('api'), working('docs')]).toEqual([['Fix the lease'], ['Fix the lease']])
  })

  it('is started by each of them from one plan', async () => {
    const { outcome } = await confirms(await plans(await handed()))
    expect(outcome).toBe('confirmed')
    expect([working('api'), working('docs')]).toEqual([['Fix the lease'], ['Fix the lease']])
  })
})

describe('what is open beside it and may be the same', () => {
  /** Api's proposal, in a briefing, and an item Docs took up on the same page since. */
  async function beside(): Promise<{ id: string; other: string }> {
    await opened('api', 'docs')
    await suggestsIn(journey, 'api', { title: 'Look at the lease', link: ISSUE })
    const other = proposesIn(journey, 'api', 'Fix the slow query')
    await journey.at(on(1, 8, 1))
    worksOn(journey, 'docs', 'See to the lease', [{ kind: 'url', ref: ISSUE }])
    return { id: waiting('api').find(({ title }) => title === 'Look at the lease')!.id, other }
  }

  it('is named at the yes, and each other piece of work as well, before one starts', async () => {
    const { id } = await beside()
    await expect(accepts(id, 'api')).rejects.toMatchObject(asksFirst('See to the lease'))
    worksOn(journey, 'docs', 'Read up on the lease', [{ kind: 'url', ref: ISSUE }])
    await expect(accepts(id, 'api')).rejects.toMatchObject(asksFirst('Read up on the lease'))
    expect(await accepts(id, 'api')).toBe(true)
    expect(working('api')).toEqual(['Look at the lease'])
  })

  it('is told once to the look that brings it, and to the next look again', async () => {
    await opened('api', 'docs')
    worksOn(journey, 'docs', 'See to the lease', [{ kind: 'url', ref: ISSUE }])
    const said = { title: 'Look at the lease', link: ISSUE }
    const says = looksIn(journey, 'api')
    // Whose it is, and what it is called, is for the Superagent alone.
    await expect(says(said)).rejects.toThrow(/^Something open is on the same link already\./)
    expect(upNextOf(journey, 'api')).toEqual([])
    await expect(looksIn(journey, SUPERAGENT)(said)).rejects.toThrow(/See to the lease/)
    await says(said)
    expect(upNextOf(journey, 'api')).toMatchObject([{ title: said.title }])
  })

  it('is taken for what its owner said yes to, and not for its title alone', async () => {
    await opened('api', 'docs')
    const said = { title: 'Fix the lease', link: PULL, assign: 'Api' }
    await suggestsIn(journey, SUPERAGENT, said)
    const { id } = waiting(SUPERAGENT)[0]!
    // The same thing was seen on the issue too, which its item then links to.
    journey.goals.keepProposalLinks(id, [{ url: ISSUE, at: null, botId: SUPERAGENT }], on(1, 7))
    await journey.at(on(1, 8, 1))
    expect(await accepts(id, SUPERAGENT)).toBe(true)
    // Handed to another bot by name, the issue is work of its own.
    await suggestsIn(journey, SUPERAGENT, { ...said, link: ISSUE, assign: 'Docs' })
    const other = waiting(SUPERAGENT).find(({ assigneeBotId }) => assigneeBotId === 'docs')!
    await journey.at(on(2, 8, 1))
    expect(await accepts(other.id, SUPERAGENT)).toBe(true)
    expect([working('api'), working('docs')]).toEqual([['Fix the lease'], ['Fix the lease']])
  })

  it('stops a whole plan before any line of it is carried out, until its owner says so', async () => {
    const { id, other } = await beside()
    const planId = await plans([other, id])
    await expect(confirms(planId)).rejects.toMatchObject(asksFirst('See to the lease'))
    expect(working('api')).toEqual([])
    expect(waiting('api')).toHaveLength(2)
    expect(await confirms(planId)).toMatchObject({ outcome: 'confirmed' })
    expect(working('api')).toEqual(['Fix the slow query', 'Look at the lease'])
  })

  it('is named line by line, so no line starts beside something its owner never heard of', async () => {
    const { id, other } = await beside()
    // The other line is about a page of its own, where something is open too.
    await suggestsIn(journey, 'api', { title: 'Look at #12', link: PULL })
    await journey.at(on(2, 8, 1))
    worksOn(journey, 'docs', 'See to #12', [{ kind: 'url', ref: PULL }])
    const more = waiting('api').find(({ title }) => title === 'Look at #12')!.id
    const planId = await plans([id, other, more])
    await expect(confirms(planId)).rejects.toMatchObject(asksFirst('See to the lease'))
    await expect(confirms(planId)).rejects.toMatchObject(asksFirst('See to #12'))
    expect(await confirms(planId)).toMatchObject({ outcome: 'confirmed' })
    expect(working('api')).toHaveLength(3)
  })
})
