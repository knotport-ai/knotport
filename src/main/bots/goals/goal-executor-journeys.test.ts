// Who does what a proposal asks for: the bot its card names, and no other, from the draft to the item.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotFailureCode } from '../../../shared/bots/bot-failure-copy'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../shared/bots/chief-of-staff-policy'
import type { GoalPlanConfirmation } from '../../../shared/bots/bot-goal-plans'
import type { GoalProposalView } from '../../../shared/bots/bot-goal-views'
import type { Bot } from '../../../shared/bot-types'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { journeyEdges } from './goal-journey-host.test-fixture'
import {
  bot,
  briefingsIn,
  itemsIn,
  plansIn,
  startsIn,
  suggestsIn,
  SUPERAGENT,
  superagent,
  upNextOf,
  worksOn
} from './goal-rollup-journey.test-fixture'

let journey: Journey
let bots: Bot[]
afterEach(() => journey.close())

const LINK = 'https://github.com/acme/sync/issues/15'
const said = { title: 'Fix the lost lease', why: 'Two people hit it.', ask: 'Fix it.', link: LINK }

async function opened(chief = superagent(), ...others: Bot[]): Promise<void> {
  bots = [chief, bot('sync', { name: 'Sync Dev' }), bot('docs'), ...others]
  journey = openJourney(bots)
  journeyEdges.githubAnswers.set('acme/sync/issues/15', { number: 15, state: 'open' })
  await journey.minute()
}
const proposalsOf = (botId: string) => journey.goals.listProposals(botId)
const changes = (id: string, over: Partial<Bot>): void => {
  Object.assign(
    bots.find((entry) => entry.id === id)!,
    over
  )
}
const accepts = (id: string) =>
  journey.call<{ handled: boolean; proposal: GoalProposalView }>('bots.proposals.respond', {
    botId: SUPERAGENT,
    proposalId: id,
    response: 'accept'
  })
const plans = async (accept: string[]): Promise<string> =>
  (
    await journey.call<{ planId: string }>(
      'cos.proposals.plan',
      { callerSessionId: `home-${SUPERAGENT}`, accept },
      { kind: 'local-cli' }
    )
  ).planId
const confirms = (planId: string): Promise<GoalPlanConfirmation> =>
  journey.call('bots.proposals.confirmPlan', { botId: SUPERAGENT, planId })

/** The Superagent's proposal for Sync, in front of the owner. */
async function handedOver(): Promise<string> {
  await opened()
  await suggestsIn(journey, SUPERAGENT, { ...said, assign: 'Sync Dev' })
  await journey.at(on(1, 8, 1))
  return proposalsOf(SUPERAGENT)[0]!.id
}
const { scopes } = DEFAULT_CHIEF_OF_STAFF_CONFIG
/** Its briefing off, so the Superagent’s own digest asks, on an item of the bot it names. */
const ALONE = { ...DEFAULT_CHIEF_OF_STAFF_CONFIG, scopes: { ...scopes, bots: false } }
/** The Superagent's proposal for Sync, asking the owner on an item of Sync's. */
async function askedOnItem(): Promise<{ id: string; uid: string }> {
  await suggestsIn(journey, SUPERAGENT, { ...said, assign: 'Sync Dev' })
  await journey.at(on(1, 8, 1))
  const [asking] = itemsIn(journey, 'sync')
  expect(asking).toMatchObject({ status: 'needs_you', title: said.title })
  return { id: proposalsOf(SUPERAGENT)[0]!.id, uid: asking!.uid }
}

describe('naming who does it', () => {
  it.each(['Sync Dev', 'sync dev', 'bot:Sync Dev', 'bot:sync'])(
    'is the Superagent’s, by "%s"',
    async (assign) => {
      await opened()
      await suggestsIn(journey, SUPERAGENT, { ...said, assign })
      expect(proposalsOf(SUPERAGENT)).toMatchObject([{ botId: SUPERAGENT, assigneeBotId: 'sync' }])
    }
  )

  it('of itself, or of nobody, leaves it with the bot that proposes it', async () => {
    await opened()
    await suggestsIn(journey, SUPERAGENT, { ...said, assign: 'me' })
    await suggestsIn(journey, 'docs', { title: 'Update the guide', assign: 'Docs' })
    await suggestsIn(journey, 'sync', { title: 'Tidy the logs' })
    for (const botId of [SUPERAGENT, 'docs', 'sync']) {
      expect(proposalsOf(botId)).toMatchObject([{ botId, assigneeBotId: null }])
    }
  })

  it('is refused to every other bot, and to a Superagent that may not delegate', async () => {
    await opened()
    await expect(suggestsIn(journey, 'docs', { ...said, assign: 'Sync Dev' })).rejects.toThrow(
      /^Only the Superagent can propose work for another bot\./
    )
    journey.close()
    await opened(
      superagent({
        chiefOfStaff: { ...DEFAULT_CHIEF_OF_STAFF_CONFIG, scopes: { ...scopes, delegate: false } }
      })
    )
    await expect(suggestsIn(journey, SUPERAGENT, { ...said, assign: 'Sync Dev' })).rejects.toThrow(
      /^Only the Superagent can propose work for another bot\./
    )
    expect([...proposalsOf('docs'), ...proposalsOf(SUPERAGENT)]).toEqual([])
  })

  it.each([
    ['nobody here has', 'Payroll', /Payroll/],
    ['of a paused one', 'Away', /^Away is paused/],
    ['of one with no Home Chat', 'New', /^New has no Home Chat/]
  ])('is refused by a name %s', async (_who, assign, why) => {
    await opened(superagent(), bot('away', { paused: true }), bot('new', { chatSessionId: null }))
    await expect(suggestsIn(journey, SUPERAGENT, { ...said, assign })).rejects.toThrow(why)
    expect(proposalsOf(SUPERAGENT)).toEqual([])
  })
})

describe('a bot that hands work over in words', () => {
  it.each([
    ['in its title', { title: 'Ask Sync Dev to fix the lease' }],
    ['in what it would do', { title: 'Fix the lease', ask: 'Tell sync dev about the lease.' }],
    ['by its address', { title: 'Fix the lease', ask: 'Send it to bot:"Sync Dev".' }],
    ['by a mention', { title: 'Hand the lease to @Sync Dev' }]
  ])('is refused, with the other named %s', async (_where, words) => {
    await opened()
    await expect(suggestsIn(journey, 'docs', words)).rejects.toThrow(
      /^This hands work to Sync Dev, which looks after its own\./
    )
    expect(proposalsOf('docs')).toEqual([])
  })

  it('is refused another bot’s item by its number, and not its own', async () => {
    await opened()
    const theirs = worksOn(journey, 'sync', 'Fix the lost lease', [])
    const own = worksOn(journey, 'docs', 'Update the guide', [])
    await expect(
      suggestsIn(journey, 'docs', { title: `Close item #${theirs.number} as stale` })
    ).rejects.toMatchObject({
      message: 'That item is another bot’s, which already has it in hand. Leave it out.'
    })
    await suggestsIn(journey, 'docs', { title: `Finish item ${own.number}` })
    expect(proposalsOf('docs')).toHaveLength(1)
  })

  it.each([
    ['before its number', (number: number) => `\u5904\u7406\u4e8b\u9879 ${number}`],
    ['before a wide mark', (number: number) => `\u5173\u95ed\u4efb\u52a1\uff03${number}`],
    ['after its number', (number: number) => `\u5173\u95ed${number}\u53f7\u4e8b\u9879`],
    ['in traditional writing', (number: number) => `\u8655\u7406\u4e8b\u9805${number}`]
  ])('is refused another bot’s item named in Chinese, %s', async (_how, naming) => {
    await opened()
    worksOn(journey, 'docs', 'Update the guide', [])
    const theirs = worksOn(journey, 'sync', 'Fix the lost lease', [])
    await expect(suggestsIn(journey, 'docs', { title: naming(theirs.number) })).rejects.toThrow(
      /^That item is another bot’s/
    )
    // Its own, and a number that is no item’s, say nothing of another bot.
    await suggestsIn(journey, 'docs', { title: naming(theirs.number - 1) })
    await suggestsIn(journey, 'docs', { title: `\u66f4\u65b0 ${theirs.number} \u7ae0` })
    expect(proposalsOf('docs')).toHaveLength(2)
  })

  it('may use a word that is also some bot’s name, or say why with a name', async () => {
    await opened(superagent(), bot('web', { name: 'Web' }))
    await suggestsIn(journey, 'docs', {
      title: 'Update the web guide',
      why: 'Sync Dev changed how it signs in.'
    })
    expect(proposalsOf('docs')).toHaveLength(1)
  })
})

describe('Go ahead', () => {
  it('starts it with the bot its card names, in that bot’s own Home Chat', async () => {
    const id = await handedOver()
    expect(briefingsIn(journey)[0]!.rows).toMatchObject([
      { id, botId: SUPERAGENT, assignee: { botId: 'sync', botName: 'Sync Dev' } }
    ])
    expect(await accepts(id)).toMatchObject({
      handled: false,
      proposal: { state: 'accepted', assigneeBotId: 'sync' }
    })
    expect(itemsIn(journey, 'sync')).toMatchObject([
      { ownerBotId: 'sync', chatId: 'home-sync', title: said.title, status: 'working' }
    ])
    expect(itemsIn(journey, SUPERAGENT)).toEqual([])
  })

  it('does so from a confirmed plan too, whose card names it', async () => {
    const id = await handedOver()
    const planId = await plans([id])
    expect(JSON.stringify(plansIn(journey))).toContain('"botName":"Sync Dev"')
    expect((await confirms(planId)).outcome).toBe('confirmed')
    expect(itemsIn(journey, 'sync')).toMatchObject([{ chatId: 'home-sync', status: 'working' }])
    expect(itemsIn(journey, SUPERAGENT)).toEqual([])
  })

  /** What stands between a bot and the work it was handed, and what its owner reads of it. */
  const HINDRANCES: [string, BotFailureCode, () => void, () => void][] = [
    [
      'is paused',
      'proposalBotPaused',
      () => changes('sync', { paused: true }),
      () => changes('sync', { paused: false })
    ],
    [
      'has no Home Chat any more',
      'proposalBotNoHome',
      () => changes('sync', { chatSessionId: null }),
      () => changes('sync', { chatSessionId: 'home-sync' })
    ],
    [
      'may not be handed work by the Superagent any more',
      'proposalMayNotAssign',
      () => {
        changes(SUPERAGENT, {
          chiefOfStaff: { ...DEFAULT_CHIEF_OF_STAFF_CONFIG, scopes: { ...scopes, delegate: false } }
        })
      },
      () => changes(SUPERAGENT, { chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG })
    ]
  ]
  const WAYS = ['its row', 'a plan', 'Up next'] as const

  describe.each(HINDRANCES)('while that bot %s', (_what, code, hinders, helps) => {
    it.each(WAYS)('is refused from %s, waits, and starts there once it can', async (way) => {
      const id = await handedOver()
      const planId = way === 'a plan' ? await plans([id]) : ''
      const [shown] = upNextOf(journey, SUPERAGENT)
      const yes = async (): Promise<unknown> =>
        way === 'a plan'
          ? confirms(planId)
          : way === 'its row'
            ? accepts(id)
            : startsIn(journey, SUPERAGENT, shown!)
      hinders()
      // In words its owner's own language has.
      await expect(yes()).rejects.toMatchObject({ data: { botFailure: { code } } })
      // Nobody else took it up in its place, and it still waits everywhere it did.
      expect(journey.goals.proposal(id)!.state).toBe('presented')
      expect(
        journey.runtime.lookAround.get(SUPERAGENT).suggestions.map(({ status }) => status)
      ).toEqual(['open'])
      expect([...itemsIn(journey, 'sync'), ...itemsIn(journey, SUPERAGENT)]).toEqual([])
      helps()
      await yes()
      expect(itemsIn(journey, 'sync')).toMatchObject([{ status: 'working', chatId: 'home-sync' }])
      expect(itemsIn(journey, SUPERAGENT)).toEqual([])
    })

    it('is brought to nobody before that', async () => {
      await opened()
      await suggestsIn(journey, SUPERAGENT, { ...said, assign: 'Sync Dev' })
      hinders()
      await journey.at(on(1, 8, 1))
      expect(proposalsOf(SUPERAGENT)).toMatchObject([{ state: 'queued', itemUid: null }])
      expect(itemsIn(journey, 'sync')).toEqual([])
    })
  })

  it('is taken back when that bot is paused between the yes and its start', async () => {
    const id = await handedOver()
    const respond = journey.runtime.goals.respond
    Object.assign(journey.runtime.goals, {
      respond: async (...answer: Parameters<typeof respond>) => {
        const outcome = await respond(...answer)
        changes('sync', { paused: true })
        return outcome
      }
    })
    await expect(accepts(id)).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalBotPaused' } }
    })
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', startOwed: false })
    expect(journey.goals.owedFeedback(SUPERAGENT)).toEqual([])
    expect([...itemsIn(journey, 'sync'), ...itemsIn(journey, SUPERAGENT)]).toEqual([])
  })

  it('is taken back as well where an item asks, which goes on asking', async () => {
    await opened(superagent({ chiefOfStaff: ALONE }))
    const { id, uid } = await askedOnItem()
    const respond = journey.runtime.goals.respond
    Object.assign(journey.runtime.goals, {
      respond: async (...answer: Parameters<typeof respond>) => {
        const outcome = await respond(...answer)
        changes('sync', { paused: true })
        return outcome
      }
    })
    await expect(accepts(id)).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalBotPaused' } }
    })
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', itemUid: uid })
    expect(itemsIn(journey, 'sync')).toMatchObject([{ uid, status: 'needs_you' }])
  })

  it('is refused for a bot that is gone', async () => {
    const id = await handedOver()
    bots.splice(1, 1)
    await expect(accepts(id)).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalBotGone' } }
    })
    expect(journey.goals.proposal(id)!.state).toBe('presented')
  })
})

describe('Start in Up next with no proposal to say yes to', () => {
  it('starts nothing, and gives the message for the bot it is for', async () => {
    await opened()
    await suggestsIn(journey, SUPERAGENT, { ...said, assign: 'Sync Dev' })
    const [shown] = upNextOf(journey, SUPERAGENT)
    journey.goals.resolveProposal(shown!.proposalId!, 'withdrawn')
    const start = () => startsIn(journey, SUPERAGENT, shown!)
    changes('sync', { paused: true })
    await expect(start()).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalBotPaused' } }
    })
    changes('sync', { paused: false })
    expect(await start()).toEqual({ ask: said.ask, botId: 'sync' })
    expect([...itemsIn(journey, 'sync'), ...itemsIn(journey, SUPERAGENT)]).toEqual([])
  })
})

describe('deleting the bot that would do it', () => {
  it('leaves what waits with its owner, whose yes then says that the bot is gone', async () => {
    const id = await handedOver()
    await suggestsIn(journey, SUPERAGENT, { title: 'Sort the week' })
    bots.splice(1, 1)
    journey.goals.forgetBot('sync')
    expect(proposalsOf(SUPERAGENT).map(({ title, state }) => [title, state])).toEqual(
      expect.arrayContaining([
        [said.title, 'presented'],
        ['Sort the week', 'queued']
      ])
    )
    expect(journey.goals.proposal(id)!.assigneeBotId).toBe('sync')
    await expect(accepts(id)).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalBotGone' } }
    })
    expect(itemsIn(journey, SUPERAGENT)).toEqual([])
  })

  it('lets go of the item that asked, which went with it', async () => {
    await opened(superagent({ chiefOfStaff: ALONE }))
    const { id } = await askedOnItem()
    bots.splice(1, 1)
    journey.goals.forgetBot('sync')
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', itemUid: null })
    await expect(accepts(id)).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalBotGone' } }
    })
  })

  it('takes a yes it still owed back, so the next minute starts nothing in its place', async () => {
    const id = await handedOver()
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(journey.items, 'startFor').mockImplementationOnce(() => {
      throw new Error('SQLITE_BUSY')
    })
    await accepts(id)
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'accepted', startOwed: true })
    bots.splice(1, 1)
    journey.goals.forgetBot('sync')
    expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', startOwed: false })
    warned.mockClear()
    await journey.at(on(1, 8, 5))
    expect([...itemsIn(journey, 'sync'), ...itemsIn(journey, SUPERAGENT)]).toEqual([])
    expect(warned.mock.calls.filter(([text]) => String(text).includes('start'))).toEqual([])
    warned.mockRestore()
  })
})
