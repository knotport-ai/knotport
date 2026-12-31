// Proposals from several bots on their way to one owner: one briefing in the Superagent's chat, each
// answer carried out by the bot that proposed it, and every bot back in its own chat when there is no
// Superagent to brief from.
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../shared/bots/chief-of-staff-policy'
import type { GoalUrgency } from '../../../shared/bots/bot-goals'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { journeyEdges } from './goal-journey-host.test-fixture'
import {
  arranges,
  bot,
  briefingsIn,
  itemsIn,
  proposesIn,
  SUPERAGENT,
  superagent
} from './goal-rollup-journey.test-fixture'
import { foundIn, proposalInput } from './goal-store.test-fixture'
import { upNextCounts } from './goal-briefed-counts'

let journey: Journey
afterEach(() => journey.close())

const proposes = (botId: string, title: string, urgency?: GoalUrgency): string =>
  proposesIn(journey, botId, title, urgency)
const briefings = () => briefingsIn(journey)
const digests = () => journey.cards().filter(({ body }) => 'goalDigest' in body)
const titles = (rows: readonly { title: string }[]) => rows.map(({ title }) => title)
const itemsOf = (botId: string) => itemsIn(journey, botId)

describe('a morning with a Superagent', () => {
  it('brings every bot’s proposals on one card, with no item, question or unread chat of their own', async () => {
    journey = openJourney([superagent(), bot('docs'), bot('api')])
    proposes('docs', 'Update the setup guide')
    proposes('api', 'Fix the slow query')
    await journey.at(on(1, 8, 1))

    const [card, ...rest] = briefings()
    expect(rest).toEqual([])
    expect(card).toMatchObject({ botId: SUPERAGENT, briefing: 'morning', more: [], filtered: [] })
    expect(card!.rows.map(({ botName, title }) => [botName, title])).toEqual([
      ['Docs', 'Update the setup guide'],
      ['Api', 'Fix the slow query']
    ])
    expect(digests()).toEqual([])
    for (const id of ['docs', 'api', SUPERAGENT]) {
      expect(itemsOf(id)).toEqual([])
      expect(journey.needsYou(id)).toBe(0)
    }
    // One alert for the lot, which opens the Superagent's chat.
    expect(journey.notices).toHaveLength(1)
    expect(journey.notices[0]).toMatchObject({ id: `goal-briefing:${card!.rollupId}` })
    // The rest of the day brings nothing twice.
    await journey.until(on(1, 12))
    expect(briefings()).toHaveLength(1)
  })

  it('shows five, folds the rest, and takes at most three from each bot', async () => {
    journey = openJourney([superagent(), bot('docs'), bot('api'), bot('web')])
    for (const id of ['docs', 'api', 'web']) {
      for (const n of [1, 2, 3, 4]) {
        proposes(id, `${id} idea ${n}`)
      }
    }
    await journey.at(on(1, 8, 1))
    await journey.settle()
    const [card] = briefings()
    expect(card!.rows).toHaveLength(5)
    expect(card!.more).toHaveLength(4)
    expect(new Set(card!.rows.map(({ botName }) => botName)).size).toBe(3)
    // What was left over waits for the afternoon.
    await journey.at(on(1, 13, 1))
    await journey.settle()
    expect(titles(briefings()[1]!.rows)).toEqual(['docs idea 4', 'api idea 4', 'web idea 4'])
    expect(briefings()[1]!.waiting).toBe(9)
  })

  it('includes what the Superagent itself proposes, as one more row', async () => {
    journey = openJourney([superagent(), bot('docs')])
    proposes(SUPERAGENT, 'Plan the next release')
    proposes('docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    expect(
      briefings()[0]!
        .rows.map(({ botName }) => botName)
        .toSorted()
    ).toEqual(['Chief', 'Docs'])
    expect(digests()).toEqual([])
  })

  it('never learns from its own briefing: nothing it wrote is found again', async () => {
    journey = openJourney([superagent(), bot('docs')])
    const items = { adapter: 'items', target: {} }
    await journey.goal(
      { title: 'Watch my items', intent: 'Say what is stuck.', probes: [items] },
      {},
      'docs'
    )
    proposes('docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    const [row] = briefings()[0]!.rows
    await journey.respond(row!.id, 'accept', 'docs')
    const goal = journey.goals.goals('docs').find(({ title }) => title === 'Watch my items')!
    await journey.until(on(1, 12))
    expect(journey.findings(goal, true)).toEqual([])
  })
})

describe('answering in a briefing', () => {
  it('starts the work with the bot that proposed it, and teaches only that bot', async () => {
    journey = openJourney([superagent(), bot('docs'), bot('api')])
    const id = proposes('docs', 'Update the setup guide')
    proposes('api', 'Fix the slow query')
    await journey.at(on(1, 8, 1))
    await journey.respond(id, 'accept', 'docs')

    expect(itemsOf('docs')).toMatchObject([
      { title: 'Update the setup guide', status: 'working', chatId: 'home-docs' }
    ])
    expect(itemsOf('docs')[0]!.uid).toBe(journey.goals.proposal(id)!.itemUid)
    const events = journey.items.events(itemsOf('docs')[0]!.uid, 0, 50)
    expect(events.findLast(({ kind }) => kind === 'commented')).toMatchObject({
      actor: { kind: 'owner' },
      // Only what the owner said. What is asked for stays the bot's own words, on its item.
      data: { text: 'Go ahead' }
    })
    expect(itemsOf('docs')[0]!.description).toBe('Do: Update the setup guide')
    expect(events[0]).toMatchObject({ kind: 'made', actor: { kind: 'bot', botId: 'docs' } })
    expect(itemsOf(SUPERAGENT)).toEqual([])
    expect(itemsOf('api')).toEqual([])
    const taught = (botId: string) => journey.goals.owedFeedback(botId)
    expect(taught('docs')).toMatchObject([{ kind: 'accepted' }])
    expect(taught('api')).toEqual([])
    expect(taught(SUPERAGENT)).toEqual([])
    // Answered from another device a moment later, it changes nothing.
    await journey.respond(id, 'not_now', 'docs')
    expect(taught('docs')).toHaveLength(1)
    expect(itemsOf('docs')).toHaveLength(1)
  })

  it('finishes the item after a restart that came right after the yes', async () => {
    journey = openJourney([superagent(), bot('docs')])
    const id = proposes('docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    // The store took the answer and the process ended before any item was made.
    journey.goals.respond('docs', id, 'accept', { kind: 'owner', device: 'desktop' }, false)
    expect(itemsOf('docs')).toEqual([])
    await journey.at(on(1, 8, 2))
    await journey.at(on(1, 8, 3))
    expect(itemsOf('docs')).toMatchObject([{ status: 'working' }])
    expect(
      journey.items
        .events(itemsOf('docs')[0]!.uid, 0, 50)
        .filter(({ kind }) => kind === 'commented')
    ).toHaveLength(1)
  })

  it('puts one off without an item, and brings it back in the briefing after', async () => {
    journey = openJourney([superagent(), bot('docs')])
    const id = proposes('docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    const until = on(1, 12)
    expect(
      await journey.call('bots.proposals.snooze', { botId: 'docs', proposalId: id, until })
    ).toEqual({ snoozed: true })
    expect((await journey.presented('docs'))[0]).toMatchObject({ snoozedUntil: until })
    expect((await upNextCounts(journey.runtime)).briefed).toEqual({})
    await journey.at(on(1, 13, 1))
    expect(titles(briefings()[1]!.rows)).toEqual(['Update the setup guide'])
    expect(briefings()[1]!.waiting).toBe(0)
    expect((await journey.presented('docs'))[0]).toMatchObject({ snoozedUntil: null })
  })
})

describe('a longer briefing', () => {
  /** The first two are of one repository, and one piece of work only where they also say the same. */
  const five = (guide2 = 'Rewrite the setup guide') => {
    journey = openJourney([superagent(), bot('docs'), bot('api')])
    return {
      guide: proposes('docs', 'Update the setup guide'),
      guide2: proposes('api', guide2),
      query: proposes('api', 'Fix the slow query'),
      typo: proposes('docs', 'Fix a typo'),
      cache: proposes('api', 'Cache the config')
    }
  }
  it('is arranged once, a little ahead, and goes out on time', async () => {
    const ids = five('Update the Setup Guide')
    journey.answerWith(
      arranges((ref) => ({
        summary: 'The slow query is what customers notice.',
        rank: [ref('Fix the slow query'), ref('Update the setup guide'), 'R99'],
        merge: [{ keep: ref('Update the setup guide'), also: [ref('Update the Setup Guide')] }],
        filter: [{ id: ref('Fix a typo'), reason: 'routine' }]
      }))
    )
    await journey.at(on(1, 7, 50))
    expect(briefings()).toEqual([])
    const runs = () => journey.runs().filter(({ title }) => title === 'Briefing')
    expect(runs()).toMatchObject([{ botId: SUPERAGENT }])
    await journey.at(on(1, 8))
    const [card] = briefings()
    expect(card).toMatchObject({
      summary: 'The slow query is what customers notice.',
      rows: [
        { id: ids.query },
        { id: ids.guide, botName: 'Docs', also: [{ id: ids.guide2, botName: 'Api' }] }
      ],
      // Handed to the run and never mentioned by it.
      more: [{ id: ids.cache }],
      filtered: [{ id: ids.typo, reason: 'routine' }]
    })
    await journey.until(on(1, 9))
    expect(runs()).toHaveLength(1)
    expect(briefings()).toHaveLength(1)
  })

  it.each([
    ['fails', () => ({ usageLimit: { resetsAt: null } })],
    ['answers in prose', () => 'Here is what matters today.'],
    ['names nothing it was handed', () => '{"rank":["R77"],"merge":[],"filter":[]}'],
    ['adds a field of its own', () => '{"rank":["R1"],"merge":[],"filter":[],"accept":["R1"]}']
  ])('goes out in the host’s own order when the run %s', async (_when, reply) => {
    five()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a limit the agent reports, in the shape its end is read in.
    journey.answerWith(reply as Parameters<Journey['answerWith']>[0])
    await journey.at(on(1, 7, 50))
    await journey.at(on(1, 8))
    const [card] = briefings()
    expect(card!.rows).toHaveLength(5)
    expect(card).toMatchObject({ more: [], filtered: [] })
    expect(card!.summary).toBeUndefined()
  })

  it('never waits at its time: a run still going is not waited for', async () => {
    const ids = five()
    const answer = Promise.withResolvers<string>()
    journey.answerWith(() => answer.promise)
    try {
      await journey.inTime(journey.at(on(1, 7, 58)))
      await journey.waitUntil(() => journey.runs().length > 0)
      expect(journey.runs()).toMatchObject([{ title: 'Briefing' }])
      expect(briefings()).toEqual([])
      await journey.inTime(journey.at(on(1, 8)))
      expect(briefings()).toHaveLength(1)
      // Its first of each bot in turn, as without any run.
      expect(briefings()[0]!.rows.map(({ id }) => id)).toEqual([
        ids.guide,
        ids.guide2,
        ids.typo,
        ids.query,
        ids.cache
      ])
      answer.resolve('{"rank":["R3"],"merge":[],"filter":[]}')
      await journey.quiet()
      await journey.at(on(1, 8, 1))
      expect(briefings()).toHaveLength(1)
    } finally {
      answer.resolve('NO_REPLY')
      await journey.quiet()
    }
  })

  it('goes out at once on a computer that slept through its time, with no run then', async () => {
    five()
    await journey.at(on(1, 9))
    expect(briefings()).toHaveLength(1)
    expect(briefings()[0]!.rows).toHaveLength(5)
    expect(journey.runs().filter(({ title }) => title === 'Briefing')).toEqual([])
  })

  it('never waits for a bot still reading what it found', async () => {
    five()
    const docs = journey.goals.goals('docs')[0]!
    foundIn(journey.goals, docs, { key: 'docs:late', summary: 'Something new' }, Date.now())
    const answer = Promise.withResolvers<string>()
    journey.answerWith(() => answer.promise)
    try {
      // The bot's own work, and so this minute, ends only with its run.
      const minute = journey.at(on(1, 8))
      await journey.waitUntil(() => journey.runs().length > 0 && briefings().length > 0)
      expect(journey.engine.triage.isRunning('docs')).toBe(true)
      expect(briefings()).toHaveLength(1)
      answer.resolve('NO_REPLY')
      await minute
    } finally {
      answer.resolve('NO_REPLY')
      await journey.quiet()
    }
  })

  it('needs no run for three or fewer', async () => {
    journey = openJourney([superagent(), bot('docs')])
    for (const n of [1, 2, 3]) {
      proposes('docs', `Idea ${n}`)
    }
    await journey.at(on(1, 7, 50))
    await journey.at(on(1, 8))
    expect(briefings()[0]!.rows).toHaveLength(3)
    expect(journey.runs()).toEqual([])
  })

  it('keeps no run’s own goal commands: arranging may propose nothing', async () => {
    five()
    const refusals: unknown[] = []
    journey.answerWith(async ({ sessionId, title }) => {
      if (title === 'Briefing') {
        await journey
          .call(
            'bots.proposals.draft',
            {
              callerSessionId: sessionId,
              ...proposalInput(journey.goals.goals('docs')[0]!.id, ['f1'])
            },
            { kind: 'local-cli' }
          )
          .catch((error: unknown) => refusals.push(error))
      }
      return 'NO_REPLY'
    })
    await journey.at(on(1, 7, 50))
    expect(refusals).toHaveLength(1)
  })

  it('keeps two that only share a repository apart, whatever the run says, so each has its own yes', async () => {
    const ids = five()
    journey.answerWith(
      arranges((ref) => ({
        rank: [ref('Update the setup guide'), ref('Fix the slow query')],
        merge: [{ keep: ref('Update the setup guide'), also: [ref('Rewrite the setup guide')] }]
      }))
    )
    await journey.at(on(1, 7, 50))
    await journey.at(on(1, 8))
    const { rows, more } = briefings()[0]!
    expect([...rows, ...more].flatMap(({ also = [] }) => also)).toEqual([])
    await journey.respond(ids.guide, 'accept', 'docs', [ids.guide2])
    expect(journey.goals.proposal(ids.guide)).toMatchObject({ state: 'accepted' })
    expect(journey.goals.proposal(ids.guide2)).toMatchObject({
      state: 'presented',
      mergedInto: null
    })
  })

  describe('with the same thing from two bots', () => {
    const merged = async () => {
      const ids = five('Update the Setup Guide')
      journey.answerWith(
        arranges((ref) => ({
          rank: [ref('Update the setup guide'), ref('Fix the slow query')],
          merge: [{ keep: ref('Update the setup guide'), also: [ref('Update the Setup Guide')] }]
        }))
      )
      await journey.at(on(1, 7, 50))
      await journey.at(on(1, 8))
      return ids
    }
    const stateOf = (id: string) => journey.goals.proposal(id)!.state
    const now = (id: string, set: string, value: string) =>
      journey.goals['db']
        .prepare(`UPDATE goal_proposals SET ${set} = ? WHERE id = ?`)
        .run(value, id)
    const taught = (botId: string) => journey.goals.owedFeedback(botId).map(({ kind }) => kind)

    it.each([
      ['title', 'Write a guide to tests'],
      ['assignee_bot_id', 'api']
    ])(
      'one an older briefing put there with another %s waits for its own answer',
      async (set, value) => {
        const { guide, guide2 } = await merged()
        now(guide, 'assignee_bot_id', 'docs')
        now(guide2, set, value)
        await journey.respond(guide, 'accept', 'docs', [guide2])
        expect([stateOf(guide), stateOf(guide2)]).toEqual(['accepted', 'presented'])
        await journey.respond(guide2, 'not_now', 'api')
        expect(stateOf(guide2)).toBe('declined')
      }
    )

    it('two an older briefing put under one, for two bots by name, are not both ended by its answer', async () => {
      const { guide, guide2, query } = await merged()
      now(query, 'title', 'Update the setup guide')
      now(query, 'merged_into', guide)
      now(query, 'assignee_bot_id', 'docs')
      now(guide2, 'assignee_bot_id', 'api')
      await journey.respond(guide, 'accept', 'docs', [guide2, query])
      expect(stateOf(guide)).toBe('accepted')
      expect([guide2, query].map(stateOf).toSorted()).toEqual(['presented', 'withdrawn'])
    })

    it('one yes covers both and teaches the other bot nothing', async () => {
      const ids = await merged()
      await journey.respond(ids.guide, 'accept', 'docs', [ids.guide2])
      expect([stateOf(ids.guide), stateOf(ids.guide2)]).toEqual(['accepted', 'withdrawn'])
      expect(taught('docs')).toEqual(['accepted'])
      expect(taught('api')).toEqual([])
      expect(itemsOf('api')).toEqual([])
      expect(itemsOf('docs')).toHaveLength(1)
      // The other bot does not bring it again while the work is under way.
      expect(() => proposes('api', 'Update the Setup Guide')).toThrow()
    })

    it('a yes to the other bot’s gives that bot the work', async () => {
      const ids = await merged()
      await journey.respond(ids.guide2, 'accept', 'api', [ids.guide])
      expect([stateOf(ids.guide), stateOf(ids.guide2)]).toEqual(['withdrawn', 'accepted'])
      expect(itemsOf('api')).toMatchObject([{ title: 'Update the Setup Guide' }])
      expect(itemsOf('docs')).toEqual([])
    })

    it('not now is said to both', async () => {
      const ids = await merged()
      await journey.respond(ids.guide, 'not_now', 'docs', [ids.guide2])
      expect([stateOf(ids.guide), stateOf(ids.guide2)]).toEqual(['declined', 'declined'])
      expect([taught('docs'), taught('api')]).toEqual([['not_now'], ['not_now']])
    })

    it('putting one off puts both off', async () => {
      const ids = await merged()
      const until = on(2, 9)
      await journey.call('bots.proposals.snooze', {
        botId: 'api',
        proposalId: ids.guide2,
        until,
        covers: [ids.guide]
      })
      const untilOf = (id: string) => journey.goals.proposal(id)!.snoozedUntil
      expect([untilOf(ids.guide), untilOf(ids.guide2), untilOf(ids.query)]).toEqual([
        until,
        until,
        null
      ])
    })

    it('an answer given where only one is shown reaches only that one', async () => {
      const ids = await merged()
      // As from its own bot's Goals: nothing there names the other bot's.
      await journey.respond(ids.guide, 'accept', 'docs')
      expect([stateOf(ids.guide), stateOf(ids.guide2)]).toEqual(['accepted', 'presented'])
      // Nor does naming a proposal of another matter reach it.
      await journey.respond(ids.guide2, 'not_now', 'api', [ids.query])
      expect([stateOf(ids.guide2), stateOf(ids.query)]).toEqual(['declined', 'presented'])
    })

    it('a plan names it once', async () => {
      const ids = await merged()
      await expect(
        journey.call(
          'cos.proposals.plan',
          { callerSessionId: `home-${SUPERAGENT}`, accept: [ids.guide], notNow: [ids.guide2] },
          { kind: 'local-cli' }
        )
      ).rejects.toThrow(/One proposal from several bots/)
    })

    it('less like this is said only to the one it was pressed on', async () => {
      const ids = await merged()
      await journey.respond(ids.guide, 'less_like_this', 'docs', [ids.guide2])
      expect([stateOf(ids.guide), stateOf(ids.guide2)]).toEqual(['declined', 'presented'])
      expect(taught('api')).toEqual([])
    })
  })
})

describe('something urgent', () => {
  it('comes to the Superagent’s chat by itself, a few times a day, then joins the briefing', async () => {
    journey = openJourney([superagent(), bot('docs'), bot('api'), bot('web'), bot('ops')])
    for (const id of ['docs', 'api', 'web', 'ops']) {
      proposes(id, `${id} is blocked`, 'urgent')
    }
    await journey.at(on(0, 10, 5))
    const urgent = briefings().filter(({ briefing }) => briefing === 'urgent')
    expect(urgent.map(({ rows }) => titles(rows))).toEqual([
      [expect.stringContaining('is blocked')],
      [expect.stringContaining('is blocked')],
      [expect.stringContaining('is blocked')]
    ])
    // The fourth waits for the briefing, which is due as these goals are new today.
    expect(briefings()).toHaveLength(4)
    expect(briefings()[3]).toMatchObject({ briefing: 'morning', waiting: 3 })
    expect(briefings()[3]!.rows).toHaveLength(1)
    expect(journey.notices).toHaveLength(4)
  })

  it('stays with a bot its owner asked to hear from directly', async () => {
    journey = openJourney([superagent(), bot('docs', { goalUrgentDirect: true })])
    proposes('docs', 'Docs is blocked', 'urgent')
    await journey.at(on(0, 10, 5))
    expect(briefings()).toEqual([])
    expect(journey.needsYou('docs')).toBe(1)
    // It is not taken into the next briefing either.
    await journey.until(on(1, 9))
    expect(briefings()).toEqual([])
    expect(journey.needsYou('docs')).toBe(1)
  })
})

describe('without one Superagent to brief from', () => {
  it.each([
    ['none', []],
    ['two', [superagent(), superagent({ id: 'second', name: 'Second', folder: 'second' })]],
    ['a paused one', [superagent({ paused: true })]],
    ['one with no chat', [superagent({ chatSessionId: null })]],
    [
      'one that may not read other bots',
      [
        superagent({
          chiefOfStaff: {
            ...DEFAULT_CHIEF_OF_STAFF_CONFIG,
            scopes: { ...DEFAULT_CHIEF_OF_STAFF_CONFIG.scopes, bots: false }
          }
        })
      ]
    ]
  ])('with %s, each bot asks in its own chat as before', async (_what, others) => {
    journey = openJourney([bot('docs'), ...others])
    proposes('docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    expect(digests()).toMatchObject([{ sessionId: 'home-docs' }])
    expect(journey.needsYou('docs')).toBe(1)
    expect(briefings()).toEqual([])
  })

  it('a yes there too says only what its owner said, never what the bot asked for', async () => {
    journey = openJourney([bot('docs')])
    const id = proposes('docs', 'Update the setup guide')
    await journey.at(on(1, 8, 1))
    await journey.respond(id, 'accept', 'docs')
    const [item] = itemsOf('docs')
    expect(item).toMatchObject({ status: 'working', description: 'Do: Update the setup guide' })
    const events = journey.items.events(item!.uid, 0, 50)
    const said = events.filter(({ kind, actor }) => kind === 'commented' && actor.kind === 'owner')
    expect(said).toMatchObject([{ data: { text: 'Go ahead' } }])
  })

  it('a bot set to its own chat keeps to it while others are briefed', async () => {
    journey = openJourney([superagent(), bot('docs', { goalRollup: 'direct' }), bot('api')])
    proposes('docs', 'Update the setup guide')
    proposes('api', 'Fix the slow query')
    await journey.at(on(1, 8, 1))
    expect(titles(briefings()[0]!.rows)).toEqual(['Fix the slow query'])
    expect(digests()).toMatchObject([{ sessionId: 'home-docs' }])
    expect([journey.needsYou('docs'), journey.needsYou('api')]).toEqual([1, 0])
  })
})

describe('moving between the two', () => {
  it('takes in what already waits in other chats, once, and closes the items that asked', async () => {
    const chief = superagent({ paused: true })
    journey = openJourney([chief, bot('docs'), bot('api')])
    const id = proposes('docs', 'Update the setup guide')
    proposes('api', 'Fix the slow query')
    await journey.at(on(1, 8, 1))
    expect([journey.needsYou('docs'), journey.needsYou('api')]).toEqual([1, 1])
    // The owner wrote about one of them, so that conversation stays where it is.
    const [asked] = itemsOf('api')
    journey.items.ownerComment(
      asked!.uid,
      'Which query?',
      { kind: 'owner' },
      [],
      undefined,
      'r1',
      undefined,
      true
    )

    chief.paused = false
    const alerts = journey.notices.length
    await journey.at(on(1, 9))
    expect(briefings()).toHaveLength(1)
    expect(titles(briefings()[0]!.rows)).toEqual(['Update the setup guide'])
    expect([journey.needsYou('docs'), journey.needsYou('api')]).toEqual([0, 1])
    expect(itemsOf('docs')).toMatchObject([{ status: 'canceled' }])
    expect(journey.goals.proposal(id)!.state).toBe('presented')
    // They alerted once already.
    expect(journey.notices).toHaveLength(alerts)
    expect(journey.goals.owedFeedback('docs')).toEqual([])
    await journey.until(on(1, 12))
    expect(briefings()).toHaveLength(1)
  })

  it('gives each bot its proposals back when the Superagent stops', async () => {
    const chief = superagent()
    journey = openJourney([chief, bot('docs'), bot('api')])
    const id = proposes('docs', 'Update the setup guide')
    const later = proposes('docs', 'Add a glossary')
    proposes('api', 'Fix the slow query')
    await journey.at(on(1, 8, 1))
    await journey.call('bots.proposals.snooze', {
      botId: 'docs',
      proposalId: later,
      until: on(2, 9)
    })
    chief.paused = true
    const alerts = journey.notices.length
    // One minute may only be a chat being replaced.
    await journey.at(on(1, 9))
    expect(journey.needsYou('docs')).toBe(0)
    await journey.at(on(1, 9, 1))
    expect([journey.needsYou('docs'), journey.needsYou('api')]).toEqual([1, 1])
    expect(digests().map(({ sessionId }) => sessionId)).toEqual(['home-docs', 'home-api'])
    expect(journey.notices).toHaveLength(alerts)
    await journey.respond(id, 'accept', 'docs')
    expect(itemsOf('docs')).toMatchObject([{ status: 'working' }])
    // What was put off comes back to its bot when its time does.
    await journey.at(on(2, 9, 1))
    await journey.at(on(2, 9, 2))
    expect(journey.goals.proposal(later)).toMatchObject({ state: 'presented', rollupId: null })
    expect(journey.goals.proposal(later)!.itemUid).not.toBeNull()
  })

  it('writes a card its chat would not take once it can, and gives up after a while', async () => {
    journey = openJourney([superagent(), bot('docs')])
    proposes('docs', 'Update the setup guide')
    journeyEdges.chatsTake = false
    await journey.at(on(1, 8, 1))
    expect(journey.notices).toEqual([])
    journeyEdges.chatsTake = true
    await journey.at(on(1, 8, 2))
    expect(briefings()).toHaveLength(1)
    expect(journey.notices).toHaveLength(1)
    await journey.until(on(1, 9))
    expect(briefings()).toHaveLength(1)

    proposes('docs', 'Add a glossary')
    journeyEdges.chatsTake = false
    await journey.at(on(1, 13, 1))
    await journey.at(on(1, 13, 32))
    expect(journey.needsYou('docs')).toBe(1)
  })

  it('alerts of such a card only for what was not put off, and still lists all of it', async () => {
    journey = openJourney([superagent(), bot('docs')])
    const id = proposes('docs', 'Update the setup guide')
    proposes('docs', 'Add a glossary')
    journeyEdges.chatsTake = false
    await journey.at(on(1, 8, 1))
    const until = on(3, 9)
    await journey.call('bots.proposals.snooze', { botId: 'docs', proposalId: id, until })
    journeyEdges.chatsTake = true
    await journey.at(on(1, 8, 2))
    expect(briefings().map(({ rows }) => titles(rows))).toEqual([
      ['Update the setup guide', 'Add a glossary']
    ])
    expect(journey.notices.map(({ body }) => body)).toEqual(['Add a glossary'])
  })

  it('writes such a card however many later ones wait, and alerts nobody of what was put off', async () => {
    journey = openJourney([superagent(), bot('docs')])
    const id = proposes('docs', 'Update the setup guide')
    journeyEdges.chatsTake = false
    await journey.at(on(1, 8, 1))
    const { rollupId } = journey.goals.proposal(id)!
    const until = on(3, 9)
    await journey.call('bots.proposals.snooze', { botId: 'docs', proposalId: id, until })
    for (let page = 0; page < 200; page += 1) {
      const title = `Read page ${page}`
      const rows = [{ id: proposes('docs', title), botId: 'docs', botName: 'Docs', title }]
      const made = journey.goals.openRollup({
        botId: SUPERAGENT,
        slot: `page:${page}`,
        sessionId: null,
        alerts: false,
        draft: {
          botId: SUPERAGENT,
          briefing: 'morning',
          rows,
          more: [],
          filtered: [],
          waiting: 0,
          handled: [],
          handledCount: 0
        },
        standsFor: []
      })
      journey.goals.rollupDelivered(made!.id)
    }
    await journey.at(on(1, 8, 40))
    expect(journey.goals.undeliveredRollups()).toMatchObject([{ id: rollupId }])
    journeyEdges.chatsTake = true
    await journey.at(on(1, 8, 41))
    expect(briefings()).toMatchObject([{ rollupId }])
    expect(journey.notices).toEqual([])
  })
})

describe('what the sidebar counts', () => {
  it('is the Superagent’s, once for every proposal', async () => {
    journey = openJourney([superagent(), bot('docs'), bot('api')])
    const id = proposes('docs', 'Update the setup guide')
    proposes('api', 'Fix the slow query')
    await journey.at(on(1, 8, 1))
    expect(await upNextCounts(journey.runtime)).toEqual({
      unseen: { [SUPERAGENT]: 2 },
      briefed: { [SUPERAGENT]: 2 }
    })
    await journey.respond(id, 'not_now', 'docs')
    expect((await upNextCounts(journey.runtime)).briefed).toEqual({ [SUPERAGENT]: 1 })
  })
})

describe('a plan from the owner’s words', () => {
  const asks = async (params: Record<string, unknown>, callerSessionId = `home-${SUPERAGENT}`) =>
    journey.call('cos.proposals.plan', { callerSessionId, ...params }, { kind: 'local-cli' })
  const briefed = async () => {
    journey = openJourney([superagent(), bot('docs'), bot('api')])
    const guide = proposes('docs', 'Update the setup guide')
    const query = proposes('api', 'Fix the slow query')
    await journey.at(on(1, 8, 1))
    return { guide, query }
  }

  it('lists what waits, and shows a card that answers nothing by itself', async () => {
    const { guide, query } = await briefed()
    expect(
      await journey.call(
        'cos.proposals',
        { callerSessionId: `home-${SUPERAGENT}` },
        { kind: 'local-cli' }
      )
    ).toMatchObject({
      total: 2,
      proposals: expect.arrayContaining([
        expect.objectContaining({ id: guide, botName: 'Docs', title: 'Update the setup guide' })
      ])
    })
    await asks({ accept: [guide], snooze: [query] })
    expect(journey.cards().at(-1)).toMatchObject({
      sessionId: `home-${SUPERAGENT}`,
      body: {
        goalPlan: {
          actions: [
            { action: 'accept', id: guide, botName: 'Docs', title: 'Update the setup guide' },
            { action: 'snooze', id: query, botName: 'Api', title: 'Fix the slow query' }
          ],
          snoozeUntil: on(2, 9)
        }
      }
    })
    expect(journey.goals.briefedProposals(SUPERAGENT)).toHaveLength(2)
    expect(itemsOf('docs')).toEqual([])
  })

  it('takes only ids that wait, once each, and no answer that is the owner’s own', async () => {
    const { guide } = await briefed()
    const cards = journey.cards().length
    await expect(asks({ accept: ['p_unknown'] })).rejects.toThrow(/Not waiting/)
    await expect(asks({ accept: [guide], notNow: [guide] })).rejects.toThrow(/once/)
    await expect(asks({})).rejects.toThrow(/Name proposals/)
    await expect(asks({ lessLikeThis: [guide] })).rejects.toThrow()
    await expect(asks({ autoDraftNext: [guide] })).rejects.toThrow()
    await expect(asks({ snooze: [guide], snoozeUntil: on(0, 9) })).rejects.toThrow(/--until/)
    expect(journey.cards()).toHaveLength(cards)
  })

  it('is the Superagent’s alone, from a chat with its owner', async () => {
    const { guide } = await briefed()
    await expect(asks({ accept: [guide] }, 'home-docs')).rejects.toThrow()
    await expect(asks({ accept: [guide] }, 'bot-look-around-goal-briefing-1')).rejects.toThrow(
      /only reads/
    )
    // Nor may any agent press the buttons itself.
    await expect(
      journey.call(
        'bots.proposals.respond',
        { botId: 'docs', proposalId: guide, response: 'accept' },
        { kind: 'local-cli' }
      )
    ).rejects.toThrow()
    await expect(
      journey.call(
        'bots.proposals.snooze',
        { botId: 'docs', proposalId: guide, until: on(2, 9) },
        { kind: 'local-cli' }
      )
    ).rejects.toThrow()
    expect(journey.goals.proposal(guide)!.state).toBe('presented')
  })
})
