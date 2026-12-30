// A yes given on the item that asks for a proposal: before that item moves, or its bot is woken, it is held
// to what a yes given anywhere else is. Each test counts the mail, since a turn that was started can't be
// taken back.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { BOT_ITEM_LIMITS, botItemEventId } from '../../../shared/bots/bot-items'
import type { BotFailureCode } from '../../../shared/bots/bot-failure-copy'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../../shared/agent-session/agent-session-attachments'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../shared/bots/chief-of-staff-policy'
import { GATEWAY_SCHEMA_VERSION } from '../../../shared/gateway/gateway-v1'
import SyncDatabase from '../../sqlite/sync-database'
import { BotItemError } from '../bot-item-error'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { journeyEdges } from './goal-journey-host.test-fixture'
import {
  bot,
  itemsIn,
  ownersDevice,
  suggestsIn,
  SUPERAGENT,
  superagent,
  worksOn
} from './goal-rollup-journey.test-fixture'
import { createGatewayCommandEffect } from '../../runtime/gateway/gateway-command-runtime'
import { targetOfLink } from './goal-target'

let journey: Journey
afterEach(() => {
  vi.restoreAllMocks()
  journey.close()
})

const PULL = 'https://github.com/acme/api/pull/12'
const SAID = { title: 'Review the lease fix', link: PULL }
const { scopes } = DEFAULT_CHIEF_OF_STAFF_CONFIG
/** Its briefing off, so what the Superagent proposes asks on an item of the bot it names. */
const ALONE = { ...DEFAULT_CHIEF_OF_STAFF_CONFIG, scopes: { ...scopes, bots: false } }

type Asked = { id: string; uid: string; botId: string }

/** A proposal asking on an item of the bot that would start on it. */
async function asked(assign?: string): Promise<Asked> {
  const chief = assign ? [superagent({ chiefOfStaff: ALONE })] : []
  journey = openJourney([...chief, bot('api', { name: 'Api' }), bot('docs')])
  await journey.minute()
  await suggestsIn(journey, assign ? SUPERAGENT : 'api', { ...SAID, ...(assign ? { assign } : {}) })
  await journey.at(on(1, 9, 1))
  const [item] = itemsIn(journey, 'api')
  expect(item).toMatchObject({ status: 'needs_you', title: SAID.title })
  const [proposal] = journey.goals.proposalsOfItems([item!.uid])
  expect(await journey.mailOf(item!.uid)).toEqual({ delivered: 0, owed: 0 })
  return { id: proposal!.id, uid: item!.uid, botId: proposal!.botId }
}

const ownerWords = (uid: string) =>
  journey.items
    .events(uid, 0, 100)
    .filter(({ kind, actor }) => kind === 'commented' && actor.kind === 'owner')
    .map(({ data }) => data)
const notes = (uid: string): string[] =>
  journey.items
    .events(uid, 0, 100)
    .filter(({ kind, actor }) => kind === 'commented' && actor.kind === 'knotport')
    .map(({ data }) => String(data.text))
const question = (uid: string): string =>
  botItemEventId(Number(journey.items.get(uid)!.questionEvent))

/** Every way an owner says yes on the item, and whether they wrote anything. */
const WAYS: [string, (at: Asked) => Promise<unknown>, { wrote: boolean; paused?: string }][] = [
  [
    'a quick reply',
    ({ uid }) =>
      journey.call('bots.items.owner.comment', {
        item: uid,
        text: 'Go ahead',
        questionId: question(uid),
        requestId: 'tap-1'
      }),
    { wrote: true }
  ],
  [
    'its words, typed',
    ({ uid }) => journey.call('bots.items.owner.comment', { item: uid, text: ' Go ahead ' }),
    { wrote: true }
  ],
  [
    'its words with more after them',
    ({ uid }) =>
      journey.call('bots.items.owner.comment', { item: uid, text: 'Go ahead, and add a test' }),
    { wrote: true }
  ],
  [
    'the question shown in another chat',
    ({ uid }) =>
      journey.call('bots.items.owner.answerSharedQuestion', {
        itemUid: uid,
        event: Number(journey.items.get(uid)!.questionEvent),
        line: 0,
        option: 0
      }),
    // A paused bot's questions are shown in no other chat.
    { wrote: true, paused: 'This task is not available for shared answers.' }
  ],
  [
    'moving it to In progress',
    ({ uid }) => journey.call('bots.items.owner.status', { items: [uid], status: 'working' }),
    { wrote: false }
  ],
  [
    'moving it on with a word of their own',
    ({ uid }) =>
      journey.call('bots.items.owner.status', {
        items: [uid],
        status: 'working',
        comment: 'Start with the test.'
      }),
    { wrote: true }
  ]
]
const [QUICK] = WAYS

/** It still waits, says what it did before, and nobody was told to do anything. */
async function heldBack({ id, uid }: Asked): Promise<void> {
  expect(journey.items.get(uid)).toMatchObject({ status: 'needs_you' })
  expect(journey.goals.proposal(id)).toMatchObject({ state: 'presented', itemUid: uid })
  expect(await journey.mailOf(uid)).toEqual({ delivered: 0, owed: 0 })
  expect(journey.handled(uid)).toBe(false)
}

/** What stays on an item once something open does the same. */
const COVERED_NOTE = 'Something already open covers this. You acted on this item, so it stays open.'

describe.each(WAYS)('a yes on the item by %s', (_way, says, { wrote, paused }) => {
  it('starts it there, and wakes its bot once', async () => {
    const at = await asked()
    await says(at)
    await journey.settle()
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'working' })
    expect(journey.goals.proposal(at.id)).toMatchObject({ state: 'accepted', itemUid: at.uid })
    expect(await journey.mailOf(at.uid)).toEqual({ delivered: 1, owed: 0 })
    // Its bot is shown on it, for the mail that woke it.
    expect(journey.handled(at.uid)).toBe(true)
    // What it is about, so the next one to bring it up finds it here.
    expect(journey.items.links(at.uid)).toMatchObject([{ kind: 'pr', ref: 'acme/api#12' }])
    await journey.at(on(1, 9, 5))
    expect(await journey.mailOf(at.uid)).toEqual({ delivered: 1, owed: 0 })
  })

  it('starts nothing where another item does the same, and wakes nobody', async () => {
    const at = await asked()
    const other = worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
    await expect(says(at)).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalCovered', params: { title: other.title } } }
    })
    await journey.settle()
    await heldBack(at)
    // Said at once, below what they wrote, and not only when the clock next looks.
    expect(notes(at.uid)).toEqual(wrote ? [COVERED_NOTE] : [])
    // Their words are kept, as words that answered nothing.
    expect(ownerWords(at.uid)).toEqual(
      wrote ? [expect.objectContaining({ held: true, plain: true })] : []
    )
    expect(await journey.mailOf(other.uid)).toEqual({ delivered: 0, owed: 0 })
    const all = [...itemsIn(journey, 'api'), ...itemsIn(journey, 'docs')]
    expect(all.filter(({ status }) => status === 'working').map(({ uid }) => uid)).toEqual([
      other.uid
    ])
  })

  it('starts nothing for a bot that is paused, and says why', async () => {
    const at = await asked()
    await journey.changeBot('api', { paused: true })
    await expect(says(at)).rejects.toMatchObject(
      paused ? { message: paused } : { data: { botFailure: { code: 'proposalBotPaused' } } }
    )
    await journey.settle()
    await heldBack(at)
    expect(notes(at.uid)).toEqual(wrote && !paused ? [expect.stringContaining('paused')] : [])
  })
})

describe('a yes that was held back', () => {
  const says = QUICK![1]

  it('stays on the item with one reason, asks on, and starts once nothing is in its way', async () => {
    const at = await asked()
    const other = worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
    await expect(says(at)).rejects.toThrow(/is already open and covers this/)
    // The answer was lost on its way back, so it is sent again.
    await expect(says(at)).rejects.toThrow(/is already open and covers this/)
    await journey.at(on(1, 9, 30))
    await journey.at(on(1, 9, 31))
    await heldBack(at)
    expect(ownerWords(at.uid)).toHaveLength(1)
    expect(notes(at.uid)).toEqual([COVERED_NOTE])
    journey.items.ownerStatus({ uids: [other.uid], to: 'done' }, { kind: 'owner' })
    // Nothing starts by itself: they say so again.
    await journey.at(on(1, 9, 32))
    await heldBack(at)
    await says(at)
    await journey.settle()
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'working' })
    expect(journey.goals.proposal(at.id)).toMatchObject({ state: 'accepted' })
    expect(await journey.mailOf(at.uid)).toEqual({ delivered: 1, owed: 0 })
  })

  it('is no yes to what its bot does next with the item', async () => {
    const at = await asked()
    worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
    await expect(says(at)).rejects.toThrow(/covers this/)
    journey.items.set(
      at.uid,
      { status: 'working' },
      { kind: 'bot', botId: 'api', chatId: 'home-api' }
    )
    journey.runtime.botItems.changed([journey.items.get(at.uid)!])
    await journey.settle()
    expect(journey.goals.proposal(at.id)).toMatchObject({ state: 'presented' })
  })

  it('is the second of two given at once on one thing, each on an item of its own', async () => {
    const first = await asked()
    // As a race left them: Docs asks for the same on an item of its own.
    await suggestsIn(journey, 'docs', { title: 'Review the lease', link: `${PULL}0` })
    await journey.at(on(2, 9, 1))
    const db = new SyncDatabase(journey.paths.goals)
    db.prepare('UPDATE goal_proposals SET scope_key = ?').run(targetOfLink(PULL))
    db.close()
    const second = itemsIn(journey, 'docs')[0]!
    expect(second).toMatchObject({ status: 'needs_you' })
    const answers = await Promise.allSettled([says(first), says({ ...first, uid: second.uid })])
    await journey.settle()
    expect(answers.map(({ status }) => status).toSorted()).toEqual(['fulfilled', 'rejected'])
    const mailed = await Promise.all([first.uid, second.uid].map((uid) => journey.mailOf(uid)))
    expect(mailed.map(({ delivered, owed }) => [delivered, owed]).toSorted()).toEqual([
      [0, 0],
      [1, 0]
    ])
    expect([first.uid, second.uid].map((uid) => journey.items.get(uid)!.status).toSorted()).toEqual(
      ['needs_you', 'working']
    )
  })
})

describe('an answer given on the question in another chat', () => {
  const answers = (uid: string, said: Record<string, unknown>) =>
    journey.call('bots.items.owner.answerSharedQuestion', {
      itemUid: uid,
      event: Number(journey.items.get(uid)!.questionEvent),
      line: 0,
      ...said
    })
  /** Not a word of it was kept, and nobody was woken. */
  async function untouched(at: Asked): Promise<void> {
    await journey.settle()
    await heldBack(at)
    expect(ownerWords(at.uid)).toEqual([])
    expect(notes(at.uid)).toEqual([])
    expect(journey.mail).toEqual([])
    expect(journey.handled(at.uid)).toBe(false)
  }

  it.each([
    ['a yes', { option: 0 }],
    ['a yes with more after it', { text: 'Go ahead, and add a test' }],
    ['any other words', { text: 'Which part of it?' }]
  ])('writes nothing of %s that could not be read first', async (_what, said) => {
    const at = await asked()
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    // Only this one read fails: the store takes writes again by the very next call.
    const store = journey.runtime.botItems.store()
    const read = vi.spyOn(store, 'readSharedAnswer')
    for (const failure of [
      new Error('database is locked'),
      new BotItemError('items_unavailable', 'The items could not be reached.')
    ]) {
      read.mockRejectedValueOnce(failure)
      await expect(answers(at.uid, { ...said, requestId: 'tap-1' })).rejects.toMatchObject({
        data: { botFailure: { code: 'proposalItemsUnread' } }
      })
      await untouched(at)
    }
    expect(warned).toHaveBeenCalled()
    // Sent again, it is the answer it always was.
    await answers(at.uid, { ...said, requestId: 'tap-1' })
    await journey.settle()
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'working' })
    expect(await journey.mailOf(at.uid)).toEqual({ delivered: 1, owed: 0 })
  })

  it('is held to what any answer there is, though it says yes', async () => {
    const at = await asked()
    const attached = `Go ahead, as in @/data/${AGENT_SESSION_ATTACHMENTS_DIR_NAME}/plan.png`
    await expect(answers(at.uid, { text: attached })).rejects.toMatchObject({
      code: 'invalid_argument',
      message: 'Attach files in the original task.'
    })
    await untouched(at)
    await expect(answers(at.uid, { line: 3, option: 0 })).rejects.toBeInstanceOf(BotItemError)
    await untouched(at)
    const long = `Go ahead, ${'and '.repeat(BOT_ITEM_LIMITS.text)}`
    const event = Number(journey.items.get(at.uid)!.questionEvent)
    expect(() =>
      journey.items.readSharedAnswer(at.uid, {
        expectedBotId: 'api',
        event,
        line: 0,
        option: undefined,
        text: long
      })
    ).toThrow(BotItemError)
    await expect(
      journey.call('bots.items.owner.comment', { item: at.uid, text: long })
    ).rejects.toMatchObject({ code: 'invalid_argument' })
    await untouched(at)
  })

  it('counts once, however often it is sent', async () => {
    const at = await asked()
    const event = Number(journey.items.get(at.uid)!.questionEvent)
    const yes = { event, option: 0, requestId: 'tap-1' }
    expect(await answers(at.uid, yes)).toMatchObject({ status: 'answered' })
    expect(await answers(at.uid, yes)).toMatchObject({
      status: 'already_answered',
      eventId: expect.stringMatching(/^e\d+$/)
    })
    await journey.settle()
    expect(ownerWords(at.uid)).toHaveLength(1)
    expect(await journey.mailOf(at.uid)).toEqual({ delivered: 1, owed: 0 })
  })
})

it.each([
  [
    'on the item',
    (uid: string) =>
      journey.call('bots.items.owner.comment', { item: uid, text: 'Go ahead', requestId: 'tap-1' })
  ],
  [
    'in another chat',
    (uid: string) =>
      journey.call('bots.items.owner.answerSharedQuestion', {
        itemUid: uid,
        event: Number(journey.items.get(uid)!.questionEvent),
        line: 0,
        option: 0,
        requestId: 'tap-1'
      })
  ]
])('is no yes to what the item asks by now, when an old one is sent again %s', async (_, says) => {
  const at = await asked()
  worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
  await expect(says(at.uid)).rejects.toThrow(/covers this/)
  const asks = { prompt: 'Delete the old notes?', options: [{ label: 'Go ahead' }] }
  journey.items.set(
    at.uid,
    { status: 'needs_you', ask: { intent: 'decision', questions: [asks] } },
    { kind: 'bot', botId: 'api', chatId: 'home-api' }
  )
  // The proposal ran out by then, so the item asks for nothing but that.
  const db = new SyncDatabase(journey.paths.goals)
  db.prepare("UPDATE goal_proposals SET state = 'expired' WHERE id = ?").run(at.id)
  db.close()
  await expect(says(at.uid)).rejects.toMatchObject({ code: 'item_changed' })
  await journey.settle()
  expect(journey.items.get(at.uid)).toMatchObject({ status: 'needs_you' })
  expect(ownerWords(at.uid)).toEqual([expect.objectContaining({ held: true })])
  expect(await journey.mailOf(at.uid)).toEqual({ delivered: 0, owed: 0 })
})

describe('words that are no yes to the proposal', () => {
  it('go to its bot as on any item, whatever else is open', async () => {
    const at = await asked()
    worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
    await journey.call('bots.items.owner.comment', { item: at.uid, text: 'Which part of it?' })
    await journey.settle()
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'working' })
    expect(await journey.mailOf(at.uid)).toEqual({ delivered: 1, owed: 0 })
    expect(journey.goals.proposal(at.id)).toMatchObject({ state: 'presented' })
  })

  it('go to the bot of an item that asks for no proposal, though they read the same', async () => {
    await asked()
    const own = worksOn(journey, 'docs', 'Tidy the notes', [])
    journey.items.set(
      own.uid,
      {
        status: 'needs_you',
        ask: {
          intent: 'decision',
          questions: [{ prompt: 'Now?', options: [{ label: 'Go ahead' }] }]
        }
      },
      { kind: 'bot', botId: 'docs', chatId: 'home-docs' }
    )
    await journey.changeBot('docs', { paused: true })
    await journey.call('bots.items.owner.comment', { item: own.uid, text: 'Go ahead' })
    await journey.settle()
    expect(journey.items.get(own.uid)).toMatchObject({ status: 'working' })
    expect(await journey.mailOf(own.uid)).toEqual({ delivered: 1, owed: 0 })
  })

  it('moves the others on when one of several can’t start', async () => {
    const at = await asked()
    worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
    const plain = worksOn(journey, 'api', 'Tidy the notes', [])
    journey.items.ownerStatus({ uids: [plain.uid], to: 'planned' }, { kind: 'owner' })
    await expect(
      journey.call('bots.items.owner.status', { items: [at.uid, plain.uid], status: 'working' })
    ).rejects.toMatchObject({ data: { botFailure: { code: 'proposalCovered' } } })
    await heldBack(at)
    expect(journey.items.get(plain.uid)).toMatchObject({ status: 'working' })
  })
})

describe('an item its owner kept after its proposal ended', () => {
  /** Nobody said yes or no in time, but its owner wrote on the item. */
  async function kept(): Promise<Asked> {
    const at = await asked()
    await journey.call('bots.items.owner.comment', {
      item: at.uid,
      text: 'Keep this for Friday.',
      plain: true
    })
    await journey.at(on(30, 9, 30))
    expect(journey.goals.proposal(at.id)).toMatchObject({ state: 'expired' })
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'needs_you' })
    return at
  }

  it('still starts on a yes, once', async () => {
    const at = await kept()
    const { delivered } = await journey.mailOf(at.uid)
    await QUICK![1](at)
    await journey.settle()
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'working' })
    expect(await journey.mailOf(at.uid)).toEqual({ delivered: delivered + 1, owed: 0 })
  })

  it('starts nothing where something else does the same by then', async () => {
    const at = await kept()
    const { delivered } = await journey.mailOf(at.uid)
    worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
    await expect(QUICK![1](at)).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalCovered' } }
    })
    await journey.settle()
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'needs_you' })
    expect(await journey.mailOf(at.uid)).toEqual({ delivered, owed: 0 })
  })

  it('names what is open beside it, and starts once they say so after that', async () => {
    const at = await kept()
    const { delivered } = await journey.mailOf(at.uid)
    worksOn(journey, 'docs', 'See to #12', [{ kind: 'url', ref: PULL }])
    const device = ownersDevice()
    const says = () =>
      device.sayYes([at.uid], (confirm) =>
        journey.call('bots.items.owner.comment', {
          item: at.uid,
          text: 'Go ahead',
          requestId: 'tap-1',
          ...confirm
        })
      )
    // Sent as it was first, it says nothing of what they were told.
    await expect(QUICK![1](at)).rejects.toThrow(/may already be this work/)
    await expect(says()).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalBeside', params: { title: 'See to #12' } } }
    })
    await journey.settle()
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'needs_you' })
    expect(await journey.mailOf(at.uid)).toEqual({ delivered, owed: 0 })
    await says()
    await journey.settle()
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'working' })
    expect(await journey.mailOf(at.uid)).toEqual({ delivered: delivered + 1, owed: 0 })
  })

  it('starts nothing for a bot that is paused by then, and says why', async () => {
    const at = await kept()
    const { delivered } = await journey.mailOf(at.uid)
    await journey.changeBot('api', { paused: true })
    await expect(QUICK![1](at)).rejects.toMatchObject({
      data: { botFailure: { code: 'proposalBotPaused' } }
    })
    await journey.settle()
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'needs_you' })
    expect(await journey.mailOf(at.uid)).toEqual({ delivered, owed: 0 })
  })

  it('takes a yes to a later question of its bot as an answer to that question', async () => {
    const at = await kept()
    const { delivered } = await journey.mailOf(at.uid)
    const asks = { prompt: 'Also tidy the notes?', options: [{ label: 'Go ahead' }] }
    journey.items.set(
      at.uid,
      { status: 'needs_you', ask: { intent: 'decision', questions: [asks] } },
      { kind: 'bot', botId: 'api', chatId: 'home-api' }
    )
    // What would hold back a yes to the proposal says nothing about this one.
    worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
    await QUICK![1](at)
    await journey.settle()
    expect(journey.items.get(at.uid)).toMatchObject({ status: 'working' })
    expect(await journey.mailOf(at.uid)).toEqual({ delivered: delivered + 1, owed: 0 })
  })
})

describe('what changes between the yes and its start', () => {
  const REVOKED = { ...DEFAULT_CHIEF_OF_STAFF_CONFIG, scopes: { ...ALONE.scopes, delegate: false } }
  const CHANGES: [string, BotFailureCode, () => Promise<void>][] = [
    [
      'pausing its bot',
      'proposalBotPaused',
      () => journey.changeBot('api', { paused: true } satisfies Partial<Bot>)
    ],
    ['deleting its bot', 'proposalBotGone', () => journey.deleteBot('api')],
    [
      'taking the Superagent’s say back',
      'proposalMayNotAssign',
      () => journey.changeBot(SUPERAGENT, { chiefOfStaff: REVOKED })
    ],
    [
      'taking its Home Chat away',
      'proposalBotNoHome',
      async () => void journeyEdges.homes.set('api', null)
    ]
  ]

  it.each(CHANGES)('%s, is caught before the item moves', async (_what, code, change) => {
    const at = await asked('Api')
    const { respond } = journey.runtime.goals
    Object.assign(journey.runtime.goals, {
      respond: async (...answer: Parameters<typeof respond>) => {
        const outcome = await respond(...answer)
        await change()
        return outcome
      }
    })
    await expect(QUICK![1](at)).rejects.toMatchObject({ data: { botFailure: { code } } })
    await journey.settle()
    await heldBack(at)
    expect(journey.goals.owedFeedback(SUPERAGENT)).toEqual([])
  })

  it.each(CHANGES.slice(0, 3))(
    '%s, waits while the item is being written',
    async (_what, _code, change) => {
      const at = await asked('Api')
      const store = journey.runtime.botItems.store()
      const { startFor } = store
      const seen: { paused: boolean | undefined; assigns: boolean | undefined }[] = []
      let changing: Promise<void> | undefined
      vi.spyOn(store, 'startFor').mockImplementation(async (...start) => {
        changing = change()
        // Long enough for it to be written, were it not waiting.
        await journey.settle()
        const [chief, api] = [SUPERAGENT, 'api'].map((id) =>
          journey.runtime.bots.list().find((entry) => entry.id === id)
        )
        seen.push({ paused: api?.paused, assigns: chief?.chiefOfStaff?.scopes.delegate })
        return startFor(...start)
      })
      await QUICK![1](at)
      expect(seen).toEqual([{ paused: false, assigns: true }])
      expect(journey.items.get(at.uid)).toMatchObject({ status: 'working' })
      await changing
    }
  )
})

it('is refused by an item that asks something else by now, which keeps its own answer', async () => {
  const at = await asked()
  const before = question(at.uid)
  await journey.call('bots.items.owner.comment', { item: at.uid, text: 'Which part of it?' })
  journey.items.set(
    at.uid,
    {
      status: 'needs_you',
      ask: { intent: 'decision', questions: [{ prompt: 'All?', options: [] }] }
    },
    { kind: 'bot', botId: 'api', chatId: 'home-api' }
  )
  const { delivered } = await journey.mailOf(at.uid)
  await expect(
    journey.call('bots.items.owner.comment', {
      item: at.uid,
      text: 'Go ahead',
      questionId: before
    })
  ).rejects.toMatchObject({ code: 'item_changed' })
  await journey.settle()
  expect(journey.goals.proposal(at.id)).toMatchObject({ state: 'presented', itemUid: at.uid })
  expect(journey.items.get(at.uid)).toMatchObject({ status: 'needs_you' })
  expect(await journey.mailOf(at.uid)).toEqual({ delivered, owed: 0 })
})

it('starts nothing from the owner’s phone, through the gateway, that it would not start here', async () => {
  const at = await asked()
  const other = worksOn(journey, 'docs', 'Review the lease', [{ kind: 'url', ref: PULL }])
  Object.assign(journey.runtime, { getRuntimeId: () => 'runtime-1' })
  const effect = createGatewayCommandEffect(journey.runtime, () => {})
  const answers = (operationId: string) =>
    effect(
      {
        schemaVersion: GATEWAY_SCHEMA_VERSION,
        clientOperationKey: '7f1c2b8e-3a4d-4c5e-9f60-718293a4b5c6',
        targetGatewayId: 'example-host',
        authorityEpoch: 1,
        expiresAt: on(2, 9),
        type: 'answerDecision',
        attentionId: 'attention-1',
        expectedRevision: 1,
        answer: { kind: 'text', text: 'Go ahead' }
      },
      {
        actor: { accountId: 'owner', deviceId: 'phone-1' },
        channel: 'pairedDevice',
        operationId,
        admittedAt: on(1, 9),
        admit: () => undefined,
        decision: {
          id: 'attention-1',
          summary: SAID.title,
          occurredAt: on(1, 8, 1),
          kind: 'decision',
          decisionType: 'question',
          status: 'open',
          sourceRevision: String(journey.items.get(at.uid)!.version),
          target: { kind: 'botItem', botId: 'api', itemUid: at.uid, questionId: question(at.uid) }
        }
      }
    )
  // It is known that nothing began, so the phone does not wait to hear what came of it.
  expect(await answers('op-1')).toEqual({ status: 'refused' })
  await journey.settle()
  await heldBack(at)
  journey.items.ownerStatus({ uids: [other.uid], to: 'done' }, { kind: 'owner' })
  expect(await answers('op-2')).toMatchObject({ status: 'applied' })
  await journey.settle()
  expect(journey.items.get(at.uid)).toMatchObject({ status: 'working' })
  expect(await journey.mailOf(at.uid)).toEqual({ delivered: 1, owed: 0 })
})
