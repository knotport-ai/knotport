// A yes that may start what is being done already. Its owner is told of that work first, and only a yes that
// says it knows of it starts anything: never the first one given twice, sent again, or given on another
// device. Each test counts what bots were woken with, by the mail that really reached their chats.
import { afterEach, describe, expect, it } from 'vitest'
import type { BesideConfirm } from '../../../shared/bots/bot-beside-confirm'
import { BotFailureError, type BotFailure } from '../../../shared/bots/bot-failure-copy'
import type { Suggestion } from '../../../shared/bots/bot-look-around'
import { botItemEventId } from '../../../shared/bots/bot-items'
import SyncDatabase from '../../sqlite/sync-database'
import type { BotItemLinkInput } from '../bot-items-input'
import type { BotItemRecord } from '../bot-items-schema'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  bot,
  itemsIn,
  looksIn,
  proposesIn,
  startsIn,
  suggestsIn,
  SUPERAGENT,
  superagent,
  upNextOf,
  worksOn
} from './goal-rollup-journey.test-fixture'

let journey: Journey
afterEach(() => journey.close())

const ISSUE = 'https://github.com/acme/sync/issues/15'
const PULL = 'https://github.com/acme/api/pull/12'
const SAID = { title: 'Look at the lease', link: ISSUE }

type Asked = { id: string; uid: string; shown: Suggestion }

/** Api's proposal on an item that asks, which Up next still lists. */
async function asked(): Promise<Asked> {
  journey = openJourney([bot('api'), bot('docs')])
  await journey.minute()
  await suggestsIn(journey, 'api', SAID)
  const [shown] = upNextOf(journey, 'api')
  await journey.at(on(1, 9, 1))
  const [item] = itemsIn(journey, 'api')
  const [proposal] = journey.goals.proposalsOfItems([item!.uid])
  return { id: proposal!.id, uid: item!.uid, shown: shown! }
}
/** An item of Docs on the same page, which nothing proves to be this work. */
const beside = (title: string, more: BotItemLinkInput[] = []): BotItemRecord =>
  worksOn(journey, 'docs', title, [{ kind: 'url', ref: ISSUE }, ...more])

const refusalOf = async (yes: Promise<unknown>): Promise<BotFailure> => {
  const failed = await yes.then(
    () => null,
    (error: unknown) => error
  )
  await journey.settle()
  if (!(failed instanceof BotFailureError)) {
    throw failed ?? new Error('It started')
  }
  return failed.data.botFailure
}
const names = (title: string) => ({ code: 'proposalBeside', params: { title } })
const tokenOf = ({ params }: BotFailure): string => String(params?.confirm)

/** Every way an owner says yes to one proposal. */
const WAYS: [string, (at: Asked, confirm: BesideConfirm) => Promise<unknown>][] = [
  [
    'its card',
    ({ id }, confirm) =>
      journey.call('bots.proposals.respond', {
        botId: 'api',
        proposalId: id,
        response: 'accept',
        ...confirm
      })
  ],
  ['Up next', ({ shown }, confirm) => startsIn(journey, 'api', shown, confirm)],
  [
    'the item',
    ({ uid }, confirm) =>
      journey.call('bots.items.owner.comment', {
        item: uid,
        text: 'Go ahead',
        questionId: botItemEventId(Number(journey.items.get(uid)!.questionEvent)),
        requestId: 'tap-1',
        ...confirm
      })
  ],
  [
    'its question in another chat',
    ({ uid }, confirm) =>
      journey.call('bots.items.owner.answerSharedQuestion', {
        itemUid: uid,
        event: Number(journey.items.get(uid)!.questionEvent),
        line: 0,
        option: 0,
        requestId: 'tap-1',
        ...confirm
      })
  ],
  [
    'moving its item to In progress',
    ({ uid }, confirm) =>
      journey.call('bots.items.owner.status', { items: [uid], status: 'working', ...confirm })
  ]
]

/** It waits as it did, and nobody was woken for it. */
async function waits({ id, uid }: Asked): Promise<void> {
  expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', itemUid: uid })
  expect(journey.items.get(uid)).toMatchObject({ status: 'needs_you' })
  expect(itemsIn(journey, 'api')).toHaveLength(1)
  expect(await journey.mailOf(uid)).toEqual({ delivered: 0, owed: 0 })
  expect(journey.handled(uid)).toBe(false)
}
async function started({ id, uid }: Asked): Promise<void> {
  await journey.settle()
  expect(journey.goals.proposal(id)).toMatchObject({ state: 'accepted', itemUid: uid })
  expect(journey.items.get(uid)).toMatchObject({ status: 'working' })
  expect(await journey.mailOf(uid)).toEqual({ delivered: 1, owed: 0 })
  expect(journey.handled(uid)).toBe(true)
}

describe.each(WAYS)('a yes by %s', (way, says) => {
  it('is told the same as another given at once, and neither starts it', async () => {
    const at = await asked()
    beside('See to the lease')
    const told = await Promise.all([refusalOf(says(at, {})), refusalOf(says(at, {}))])
    expect(told).toMatchObject([names('See to the lease'), names('See to the lease')])
    expect(tokenOf(told[0]!)).toBe(tokenOf(told[1]!))
    await waits(at)
  })

  it('is told the same each time it is sent again, until it says what it was told of', async () => {
    const at = await asked()
    beside('See to the lease')
    const first = await refusalOf(says(at, {}))
    for (let again = 0; again < 3; again += 1) {
      expect(await refusalOf(says(at, {}))).toEqual(first)
    }
    await waits(at)
    await says(at, { confirmBeside: [tokenOf(first)] })
    await started(at)
  })

  it('is told of each of two pieces of work, whichever of them it knew of', async () => {
    const at = await asked()
    beside('See to the lease')
    beside('Read up on the lease')
    const one = await refusalOf(says(at, {}))
    expect(one).toMatchObject(names('See to the lease'))
    const other = await refusalOf(says(at, { confirmBeside: [tokenOf(one)] }))
    expect(other).toMatchObject(names('Read up on the lease'))
    // Nothing was kept of the first: knowing of the second alone is not enough.
    expect(await refusalOf(says(at, { confirmBeside: [tokenOf(other)] }))).toEqual(one)
    expect(await refusalOf(says(at, {}))).toEqual(one)
    await waits(at)
    await says(at, { confirmBeside: [tokenOf(one), tokenOf(other)] })
    await started(at)
  })

  it('is told again once either of the two says something else', async () => {
    const at = await asked()
    const other = beside('See to the lease')
    const first = tokenOf(await refusalOf(says(at, {})))
    await journey.call('bots.items.owner.rename', {
      botId: 'docs',
      item: other.uid,
      title: 'Rewrite the lease',
      expectedVersion: journey.items.get(other.uid)!.version
    })
    const renamed = await refusalOf(says(at, { confirmBeside: [first] }))
    expect(renamed).toMatchObject(names('Rewrite the lease'))
    const db = new SyncDatabase(journey.paths.goals)
    db.prepare('UPDATE goal_proposals SET why = ? WHERE id = ?').run('Two were lost.', at.id)
    db.close()
    const told = await refusalOf(says(at, { confirmBeside: [first, tokenOf(renamed)] }))
    // Up next lists the words themselves, so there it is another suggestion altogether.
    expect(told).toMatchObject(
      way === 'Up next' ? { code: 'suggestionChanged' } : names('Rewrite the lease')
    )
    expect([first, tokenOf(renamed)]).not.toContain(tokenOf(told))
    await waits(at)
  })

  it('is told again once the item of another proposal its owner took up is renamed', async () => {
    const at = await asked()
    await suggestsIn(journey, 'docs', { title: 'Go over the lease', link: ISSUE })
    const [other] = upNextOf(journey, 'docs')
    await startsIn(journey, 'docs', other!)
    const [item] = itemsIn(journey, 'docs')
    expect(journey.goals.proposal(other!.proposalId!)).toMatchObject({
      state: 'accepted',
      itemUid: item!.uid
    })
    const first = await refusalOf(says(at, {}))
    expect(first).toMatchObject(names('Go over the lease'))
    await journey.call('bots.items.owner.rename', {
      botId: 'docs',
      item: item!.uid,
      title: 'Rewrite the lease',
      expectedVersion: journey.items.get(item!.uid)!.version
    })
    const renamed = await refusalOf(says(at, { confirmBeside: [tokenOf(first)] }))
    expect(renamed).toMatchObject(names('Rewrite the lease'))
    expect(tokenOf(renamed)).not.toBe(tokenOf(first))
    await waits(at)
    await says(at, { confirmBeside: [tokenOf(renamed)] })
    await started(at)
  })
})

it('is not taken for a yes that knew, on the word of another proposal beside the same work', async () => {
  const at = await asked()
  beside('See to the lease')
  // The same page, brought up as something else to do.
  const says = looksIn(journey, 'docs')
  const other = { title: 'Go over the lease', link: ISSUE }
  // Told of what is open there, the look still brings it.
  await expect(says(other)).rejects.toThrow(/Already open on the same link/)
  await says(other)
  const [shown] = upNextOf(journey, 'docs')
  const token = tokenOf(await refusalOf(startsIn(journey, 'docs', shown!)))
  expect(await refusalOf(WAYS[0]![1](at, { confirmBeside: [token] }))).toMatchObject(
    names('See to the lease')
  )
  await waits(at)
})

describe('a plan', () => {
  const plans = async (accept: string[]): Promise<string> =>
    (
      await journey.call<{ planId: string }>(
        'cos.proposals.plan',
        { callerSessionId: `home-${SUPERAGENT}`, accept },
        { kind: 'local-cli' }
      )
    ).planId
  const waiting = () => journey.goals.listProposals('api', { states: ['presented'] })
  const working = () => itemsIn(journey, 'api').map(({ title }) => title)

  /** Three lines of one briefing: two on pages of their own, and one nothing is beside. */
  async function planned(): Promise<(confirm: BesideConfirm) => Promise<{ outcome: string }>> {
    journey = openJourney([superagent(), bot('api'), bot('docs')])
    await journey.minute()
    await suggestsIn(journey, 'api', SAID)
    await suggestsIn(journey, 'api', { title: 'Look at #12', link: PULL })
    proposesIn(journey, 'api', 'Fix the slow query')
    await journey.at(on(1, 8, 1))
    expect(waiting()).toHaveLength(3)
    const planId = await plans(waiting().map(({ id }) => id))
    return (confirm) =>
      journey.call('bots.proposals.confirmPlan', { botId: SUPERAGENT, planId, ...confirm })
  }

  it('starts no line on two first yeses at once, nor on the same one sent again', async () => {
    const says = await planned()
    beside('See to the lease')
    const told = await Promise.all([refusalOf(says({})), refusalOf(says({}))])
    expect(told).toMatchObject([names('See to the lease'), names('See to the lease')])
    expect(await refusalOf(says({}))).toEqual(told[0])
    expect([working(), waiting().length, journey.mail]).toEqual([[], 3, []])
    expect(await says({ confirmBeside: [tokenOf(told[0]!)] })).toMatchObject({
      outcome: 'confirmed'
    })
    await journey.settle()
    expect(working()).toHaveLength(3)
    expect(journey.mail).toHaveLength(3)
  })

  it('names what is beside each of its lines, and every piece of it, before any starts', async () => {
    const says = await planned()
    beside('See to the lease')
    beside('Read up on the lease')
    worksOn(journey, 'docs', 'See to #12', [{ kind: 'url', ref: PULL }])
    const known: string[] = []
    const told: unknown[] = []
    for (let line = 0; line < 3; line += 1) {
      const refusal = await refusalOf(says({ confirmBeside: known }))
      // What it was told last alone lets nothing through.
      expect(await refusalOf(says({ confirmBeside: [tokenOf(refusal)] }))).toMatchObject({
        code: 'proposalBeside'
      })
      told.push(refusal.params?.title)
      known.push(tokenOf(refusal))
    }
    expect(told.toSorted()).toEqual(['Read up on the lease', 'See to #12', 'See to the lease'])
    expect([working(), journey.mail]).toEqual([[], []])
    expect(await says({ confirmBeside: known })).toMatchObject({ outcome: 'confirmed' })
    await journey.settle()
    expect(working()).toHaveLength(3)
  })
})

describe('what the bot that would start on it reads of a yes that was held back', () => {
  const OWN = 'https://github.com/acme/docs/pull/77'

  it.each([
    ['may be this very work', 'See to the lease', 'proposalBeside'],
    ['does the same', 'Look at the lease again', 'proposalCovered']
  ])('is nothing of another bot’s item that %s', async (_what, title, code) => {
    const at = await asked()
    // Enough of them that its number is no other’s.
    const others = Array.from({ length: 6 }, (_, n) =>
      worksOn(journey, 'docs', `Page ${n + 1}`, [])
    )
    const other = beside(code === 'proposalCovered' ? SAID.title : title, [
      { kind: 'pr', ref: 'acme/docs#77' }
    ])
    expect(other.number).toBeGreaterThan(others.at(-1)!.number)
    const { uid } = at
    const refused = await refusalOf(WAYS[2]![1](at, {}))
    // Its owner is told which it is.
    expect(refused).toMatchObject({ code, params: { title: other.title } })
    const read = await journey.call<{ item: unknown; events: { data: { text?: string } }[] }>(
      'bots.items.show',
      { callerSessionId: 'home-api', item: uid },
      { kind: 'local-cli' }
    )
    const words = JSON.stringify(read)
    // Their yes and why it waits are there for it to read, after what it asked.
    const [, ...texts] = read.events.flatMap(({ data }) => data.text ?? [])
    expect(texts).toEqual(['Go ahead', expect.stringMatching(/^Something (already )?open/)])
    expect(words).not.toContain(other.uid)
    expect(words).not.toContain(OWN)
    expect(words).not.toMatch(/acme\/docs|\b77\b/)
    expect(words).not.toMatch(new RegExp(`(#|item:|"number":)${other.number}\\b`))
    expect(words).not.toMatch(/Docs|"docs"/)
    if (code === 'proposalBeside') {
      expect(words).not.toContain(title)
    }
    await waits(at)
  })
})
