// The Superagent's briefing and plan on its owner's phone, from the line the host writes in the chat to the
// owner's answer: the phone knows only what is on the card, and answers through the methods it has.

// First: it stands in for the host's edges before anything here loads them.
import { HOME, openPhoneJourney, type PhoneJourney } from './gateway-goal-journey.test-fixture'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotFailure } from '../../../shared/bots/bot-failure-copy'
import { goalPlanBody, goalRollupBody } from '../../../shared/bots/bot-goal-rollup-cards'
import { on } from '../../bots/goals/goal-journey.test-fixture'
import {
  arranges,
  bot,
  itemsIn,
  proposesIn,
  suggestsIn,
  SUPERAGENT,
  superagent,
  worksOn
} from '../../bots/goals/goal-rollup-journey.test-fixture'
import { CHIEF, planCard, rollupCard } from './gateway-goal-cards.test-fixture'

let phone: PhoneJourney
afterEach(async () => {
  vi.restoreAllMocks()
  await phone.close()
})

const LINK = 'https://example.com/lease'
/** What a phone's own tests read too: each journey here, as the phone had it. */
const RECORDS = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'goal-cards-answers.json'), 'utf8')
)

const planIn = async (accept: string[], more: Record<string, unknown> = {}): Promise<void> => {
  const params = { callerSessionId: HOME, accept, ...more }
  await phone.journey.call('cos.proposals.plan', params, { kind: 'local-cli' })
}
/** The plan the phone was sent last, by what its card says alone. */
async function lastPlan() {
  const card = (await phone.cards()).at(-1)?.goalPlan
  return { card: card!, plan: { botId: card!.botId, planId: card!.planId } }
}
const failureOf = ({ error }: Awaited<ReturnType<PhoneJourney['ask']>>): BotFailure =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the RPC layer puts a bot's failure here, and each test checks its code.
  (error!.data as { botFailure: BotFailure }).botFailure
const linesOf = ({ result }: Awaited<ReturnType<PhoneJourney['ask']>>) =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: both plan methods answer with the plan, and each test checks its lines.
  (result as { plan: { lines: { standing: string }[] } }).plan.lines.map(({ standing }) => standing)

describe('a plan on the owner’s phone', () => {
  it('starts nothing next to work that is open until they say they know of it', async () => {
    phone = await openPhoneJourney([superagent(), bot('api'), bot('docs')])
    const { journey } = phone
    await journey.minute()
    await suggestsIn(journey, 'api', { title: 'Look at the lease', link: LINK })
    const typo = proposesIn(journey, 'docs', 'Fix a typo')
    worksOn(journey, 'docs', 'See to the lease', [{ kind: 'url', ref: LINK }])
    await journey.at(on(1, 8, 1))
    const [briefing] = await phone.cards()
    const lease = briefing!.goalRollup!.rows.find(({ botId }) => botId === 'api')!
    await planIn([lease.id], { notNow: [typo] })
    const { card, plan } = await lastPlan()
    expect(card.actions.map(({ id, action }) => [id, action])).toEqual([
      [lease.id, 'accept'],
      [typo, 'not_now']
    ])
    expect(linesOf(await phone.ask('bots.proposals.plan', plan))).toEqual(['waiting', 'waiting'])

    const told = failureOf(await phone.ask('bots.proposals.confirmPlan', plan))
    expect(told).toMatchObject({ code: 'proposalBeside', params: { title: 'See to the lease' } })
    expect(itemsIn(journey, 'api')).toEqual([])
    expect(journey.goals.proposal(typo)).toMatchObject({ state: 'presented' })
    const confirmBeside = [String(told.params!.confirm)]
    expect(await phone.ask('bots.proposals.confirmPlan', { ...plan, confirmBeside })).toMatchObject(
      { ok: true, result: { outcome: 'confirmed' } }
    )
    expect(itemsIn(journey, 'api')).toMatchObject([{ status: 'working' }])
    expect(journey.goals.proposal(typo)).toMatchObject({ state: 'declined' })
    // A second tap, or a tap on another device, does it no second time.
    expect(await phone.ask('bots.proposals.confirmPlan', plan)).toMatchObject({
      ok: true,
      result: { outcome: 'already' }
    })
    expect(itemsIn(journey, 'api')).toHaveLength(1)
    // What it answers is the host's to know, so a phone can't add to it.
    expect(
      await phone.ask('bots.proposals.confirmPlan', { ...plan, accept: [typo] })
    ).toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
    expect(await phone.recorded()).toEqual(RECORDS.planBesideOpenWork)
  })

  it('says which part of it did not start, and keeps saying so', async () => {
    phone = await openPhoneJourney([superagent(), bot('api'), bot('docs')])
    const { journey } = phone
    await journey.minute()
    const ids = [
      proposesIn(journey, 'api', 'Fix the slow query'),
      proposesIn(journey, 'docs', 'Fix a typo')
    ]
    await journey.at(on(1, 8, 1))
    await planIn(ids)
    const { plan } = await lastPlan()
    // Docs is paused in the moment after the owner's Confirm.
    const { confirmPlan } = journey.runtime.goals
    Object.assign(journey.runtime.goals, {
      confirmPlan: async (...asked: Parameters<typeof confirmPlan>) => {
        const outcome = await confirmPlan(...asked)
        await journey.changeBot('docs', { paused: true })
        return outcome
      }
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(failureOf(await phone.ask('bots.proposals.confirmPlan', plan))).toEqual({
      code: 'proposalBotPaused',
      params: { bot: 'Docs' }
    })
    expect(linesOf(await phone.ask('bots.proposals.plan', plan))).toEqual(['applied', 'unstarted'])
    expect(itemsIn(journey, 'api')).toMatchObject([{ status: 'working' }])
    expect(itemsIn(journey, 'docs')).toEqual([])
    expect(await phone.recorded()).toEqual(RECORDS.planPartUnstarted)
  })

  it('is over once its time ran out, or a line of it was answered some other way', async () => {
    phone = await openPhoneJourney([superagent(), bot('docs')])
    const { journey } = phone
    await journey.minute()
    const guide = proposesIn(journey, 'docs', 'Update the setup guide')
    const typo = proposesIn(journey, 'docs', 'Fix a typo')
    await journey.at(on(1, 8, 1))
    await planIn([guide])
    const { plan: first } = await lastPlan()
    await planIn([typo])
    const { plan: second } = await lastPlan()
    await phone.ask('bots.proposals.respond', {
      botId: 'docs',
      proposalId: guide,
      response: 'not_now'
    })
    expect(await phone.ask('bots.proposals.confirmPlan', first)).toMatchObject({
      result: { outcome: 'changed', plan: { standing: 'changed' } }
    })
    vi.setSystemTime(on(2, 8, 1))
    expect(await phone.ask('bots.proposals.confirmPlan', second)).toMatchObject({
      result: { outcome: 'expired', plan: { standing: 'expired' } }
    })
    expect(journey.goals.proposal(typo)).toMatchObject({ state: 'presented' })
    expect(itemsIn(journey, 'docs')).toEqual([])
    expect(await phone.recorded()).toEqual(RECORDS.planOver)
  })
})

describe('a briefing on the owner’s phone', () => {
  it('is answered line by line, each started by the bot its line names', async () => {
    phone = await openPhoneJourney([superagent(), bot('api'), bot('docs')])
    const { journey } = phone
    await journey.minute()
    await suggestsIn(journey, SUPERAGENT, {
      title: 'Look at the lease',
      link: LINK,
      assign: 'Docs'
    })
    proposesIn(journey, 'docs', 'Update the setup guide')
    proposesIn(journey, 'api', 'Update the Setup Guide')
    worksOn(journey, 'api', 'See to the lease', [{ kind: 'url', ref: LINK }])
    journey.answerWith(
      arranges((ref) => ({
        summary: 'The setup guide is out of date.',
        rank: [ref('Update the setup guide'), ref('Look at the lease')],
        merge: [{ keep: ref('Update the setup guide'), also: [ref('Update the Setup Guide')] }]
      }))
    )
    await journey.at(on(1, 7, 50))
    await journey.at(on(1, 8))
    const { rollupId, rows } = (await phone.cards())[0]!.goalRollup!
    const [guide, lease] = rows
    expect(guide).toMatchObject({ botId: 'docs', also: [{ botId: 'api' }] })
    expect(lease).toMatchObject({ botId: SUPERAGENT, assignee: { botId: 'docs' } })
    for (const { botId, id } of rows) {
      expect(await phone.ask('bots.proposals.list', { botId, ids: [id] })).toMatchObject({
        result: { proposals: [{ id, state: 'presented' }], missing: [] }
      })
    }

    const accepts = (row: typeof lease, more: Record<string, unknown> = {}) =>
      phone.ask('bots.proposals.respond', {
        botId: row!.botId,
        proposalId: row!.id,
        response: 'accept',
        rollupId,
        ...more
      })
    expect(await accepts(guide, { covers: guide!.also!.map(({ id }) => id) })).toMatchObject({
      ok: true,
      result: { handled: false, proposal: { state: 'accepted' } }
    })
    expect(journey.goals.proposal(guide!.also![0]!.id)).toMatchObject({ state: 'withdrawn' })
    const told = failureOf(await accepts(lease))
    expect(told).toMatchObject({ code: 'proposalBeside', params: { title: 'See to the lease' } })
    await accepts(lease, { confirmBeside: [String(told.params!.confirm)] })
    // Docs does both: its own, and the one the Superagent named it for.
    expect(itemsIn(journey, 'docs').map(({ title }) => title)).toEqual(
      expect.arrayContaining(['Update the setup guide', 'Look at the lease'])
    )
    expect(itemsIn(journey, SUPERAGENT)).toEqual([])
    expect(await phone.recorded()).toEqual(RECORDS.briefingLineByLine)
  })

  it('answers nothing from an old card once a later briefing lists it', async () => {
    phone = await openPhoneJourney([superagent(), bot('docs')])
    const { journey } = phone
    const id = proposesIn(journey, 'docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    const [first] = await phone.cards()
    const from = { botId: 'docs', proposalId: id, rollupId: first!.goalRollup!.rollupId }
    await phone.ask('bots.proposals.snooze', { ...from, until: on(1, 12) })
    await journey.at(on(1, 13, 1))
    const [old, later, ...more] = await phone.cards()
    expect([old, more]).toEqual([first, []])
    expect(later!.goalRollup).toMatchObject({ briefing: 'afternoon', rows: [{ id }] })
    expect(
      await phone.ask('bots.proposals.respond', { ...from, response: 'accept' })
    ).toMatchObject({
      ok: false,
      error: { message: expect.stringMatching(/not in this briefing/) }
    })
    expect(itemsIn(journey, 'docs')).toEqual([])
    const { rollupId } = later!.goalRollup!
    expect(
      await phone.ask('bots.proposals.respond', { ...from, rollupId, response: 'accept' })
    ).toMatchObject({ ok: true, result: { proposal: { state: 'accepted' } } })
    expect(itemsIn(journey, 'docs')).toHaveLength(1)
    expect(await phone.recorded()).toEqual(RECORDS.briefingTakenOver)
  })
})

describe('the goal cards of a chat', () => {
  const chief = { botId: SUPERAGENT }
  const plan = () => goalPlanBody(planCard(chief))

  it('reach a phone only as the chat’s own bot’s, and only when it asks', async () => {
    phone = await openPhoneJourney([superagent(), bot('docs')])
    await phone.writes(HOME, plan(), 'goal-plan:p1')
    await phone.writes(HOME, goalRollupBody(rollupCard(chief)), 'goal-rollup:r1')
    // None of these is a card of this chat's bot, though each is a line in its journal.
    await phone.writes(HOME, goalPlanBody(planCard({ planId: 'p2' })), 'goal-plan:p2')
    await phone.writes(HOME, plan(), 'goal-plan:p3')
    await phone.writes(HOME, plan(), 'look-around:p1')
    expect(CHIEF).not.toBe(SUPERAGENT)
    expect((await phone.thread()).messages.map(({ id }) => id)).toEqual([
      'knotport:goal-plan%3Ap1',
      'knotport:goal-rollup%3Ar1'
    ])
    const unasked = await phone.thread({})
    expect(unasked).toMatchObject({ messages: [] })
    expect(unasked).not.toHaveProperty('goalCardsVersion')
    // The same card in another bot's chat is not that bot's either.
    await phone.opens('home-docs', 'docs')
    phone.belongsToOwner('home-docs')
    await phone.writes('home-docs', plan(), 'goal-plan:p1')
    expect(await phone.thread(undefined, 'home-docs')).toMatchObject({
      goalCardsVersion: 1,
      messages: []
    })
  })

  it('stay with the chat they were written in when it is forked', async () => {
    phone = await openPhoneJourney([superagent()])
    const shown = async (chatId: string, limit = 40) =>
      (await phone.thread({ goalCardsVersion: 1, limit }, chatId)).messages.flatMap(
        ({ id, goalPlan, goalRollup }) => (goalPlan || goalRollup ? [id] : [])
      )
    const plans = (chatId: string, planId: string) =>
      phone.writes(chatId, goalPlanBody(planCard({ ...chief, planId })), `goal-plan:${planId}`)
    const [first, briefing, inFork, later, inSecond] = [
      'goal-plan%3Ap1',
      'goal-rollup%3Ar1',
      'goal-plan%3Ap2',
      'goal-plan%3Ap3',
      'goal-plan%3Ap4'
    ].map((id) => `knotport:${id}`)
    await plans(HOME, 'p1')
    await phone.writes(HOME, goalRollupBody(rollupCard(chief)), 'goal-rollup:r1')
    await phone.forks(HOME, 'home-fork')
    // The fork is a chat of the same bot and holds a copy of each, which would answer the same proposals.
    expect(await phone.linesIn('home-fork')).toEqual([first, briefing, 'knotport:forked-from'])
    expect((await phone.thread(undefined, 'home-fork')).messages).toMatchObject([
      { kind: 'human_comment' },
      { kind: 'bot_reply' }
    ])

    // What each chat is given from then on is its own.
    await plans('home-fork', 'p2')
    await plans(HOME, 'p3')
    expect(await shown('home-fork')).toEqual([inFork])
    expect(await shown(HOME)).toEqual([first, briefing, later])
    // Also on a page that starts after the copy.
    expect(await shown('home-fork', 1)).toEqual([inFork])

    await phone.forks('home-fork', 'home-fork-2')
    await plans('home-fork-2', 'p4')
    expect(await phone.linesIn('home-fork-2')).toEqual(
      expect.arrayContaining([first, briefing, inFork, inSecond])
    )
    expect(await shown('home-fork-2')).toEqual([inSecond])
  })

  it.each([
    ['a group', 'bot-group-member-1'],
    ['a run of its own', 'bot-look-around-1'],
    ['a chat nobody is known to have', 'chat-unknown']
  ])('are not read from %s', async (_where, sessionId) => {
    phone = await openPhoneJourney([superagent()])
    await phone.opens(sessionId, SUPERAGENT)
    if (sessionId !== 'chat-unknown') {
      phone.belongsToOwner(sessionId)
    }
    await phone.writes(sessionId, plan(), 'goal-plan:p1')
    await expect(phone.thread(undefined, sessionId)).rejects.toMatchObject({
      code: 'gateway_forbidden'
    })
  })

  it('are not read by a phone whose grant was taken back', async () => {
    phone = await openPhoneJourney([superagent()])
    await phone.writes(HOME, plan(), 'goal-plan:p1')
    expect(await phone.cards()).toHaveLength(1)
    await phone.revoke()
    await expect(phone.thread()).rejects.toMatchObject({ code: 'gateway_forbidden' })
  })
})
