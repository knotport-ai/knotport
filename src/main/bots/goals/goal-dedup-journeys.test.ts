// One piece of work comes to the owner once and starts once, whichever bots find it, however they bring
// it and wherever it is answered.
import { afterEach, describe, expect, it, vi } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import type { GoalPlanConfirmation } from '../../../shared/bots/bot-goal-plans'
import type { GoalProposalView } from '../../../shared/bots/bot-goal-views'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { closedOnGitHub, runFailed } from './goal-journey-github.test-fixture'
import { journeyEdges } from './goal-journey-host.test-fixture'
import {
  arranges,
  bot,
  briefingsIn,
  itemsIn,
  looksIn,
  proposesIn,
  suggestsIn,
  SUPERAGENT,
  superagent,
  worksOn
} from './goal-rollup-journey.test-fixture'
import { foundIn, proposalInput } from './goal-store.test-fixture'
import type { OpenItems } from './goal-open-item'
import { CI_FAILURE_WINDOW_MS } from './goal-same-work'
import { targetOfLink } from './goal-target'
import { resolve } from '../bot-look-around-suggest'

let journey: Journey
afterEach(() => journey.close())

const ISSUE = 'https://github.com/acme/sync/issues/15'
const PULL = 'https://github.com/acme/api/pull/12'
const SAVED_SIZE = 'settings window > opens at the saved size'

/** With every bot's default goal there, so a suggestion has its proposal. */
async function opened(...ids: string[]): Promise<void> {
  journey = openJourney([superagent(), ...ids.map((id) => bot(id))])
  await journey.minute()
}
/** What a bot reads of work that is not its own: that it is covered, and nothing of whose or what. */
const COVERED =
  'This is already covered, so your owner needs nothing more from you on it. Leave it out.'
/** And where nothing says whether it is the same work. */
const BESIDE =
  'Something open is on the same link already. Leave this out if that covers it. If yours is other work, send it once more.'
const openIn = (botId: string) =>
  journey.goals.listProposals(botId, { states: ['candidate', 'queued', 'presented'] })
const upNext = (botId: string) =>
  journey.runtime.lookAround
    .get(botId)
    .suggestions.filter(({ status }) => status === 'open')
    .map(({ title }) => title)
const accepts = (id: string, botId: string, over: Record<string, unknown> = {}) =>
  journey.call<{ handled: boolean; proposal: GoalProposalView }>('bots.proposals.respond', {
    botId,
    proposalId: id,
    response: 'accept',
    ...over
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

/** The file itself, for rows as an earlier version, or a race, left them. */
function within(act: (db: SyncDatabase) => void): void {
  const db = new SyncDatabase(journey.paths.goals)
  act(db)
  db.close()
}
const madeAbout = (id: string, link: string): void =>
  within((db) =>
    db.prepare('UPDATE goal_proposals SET scope_key = ? WHERE id = ?').run(targetOfLink(link), id)
  )

describe('what a bot already has open', () => {
  it.each([
    ['needs_you', 'the very page', ISSUE],
    ['working', 'one of its comments', `${ISSUE}#issuecomment-4`],
    ['waiting', 'the same page in other case', 'https://www.github.com/Acme/Sync/issues/15']
  ] as const)('is not suggested by another while it is %s, by %s', async (status, _how, link) => {
    await opened('sync', 'docs')
    const item = worksOn(journey, 'sync', 'Fix the lost lease', [{ kind: 'url', ref: ISSUE }])
    if (status !== 'working') {
      const options = [{ label: 'The first' }, { label: 'The second' }]
      const ask = { intent: 'decision' as const, questions: [{ prompt: 'Which one?', options }] }
      journey.items.set(
        item.uid,
        status === 'needs_you' ? { status, ask, intent: 'decision' } : { status, note: 'CI' },
        { kind: 'bot', botId: 'sync', chatId: 'home-sync' }
      )
    }
    const again = { title: 'Repair the lease', link }
    await expect(suggestsIn(journey, 'docs', again)).rejects.toMatchObject({ message: COVERED })
    expect(openIn('docs')).toEqual([])
    expect(upNext('docs')).toEqual([])
    // The one that coordinates them is told whose it is, and what.
    await expect(suggestsIn(journey, SUPERAGENT, again)).rejects.toThrow(
      `Already open as item ${item.number}, "Fix the lost lease", with Sync.`
    )
    // As is the bot that has it.
    await expect(suggestsIn(journey, 'sync', again)).rejects.toThrow(
      `Already open as item ${item.number}, "Fix the lost lease", with you.`
    )
  })

  it('is told of once when nothing says whether it is the same work, and what then comes stays', async () => {
    await opened('sync', 'docs')
    const item = worksOn(journey, 'sync', 'Fix the lost lease', [{ kind: 'url', ref: ISSUE }])
    const open = `Already open on the same link as item ${item.number}, "Fix the lost lease", with`
    for (const [botId, told] of [
      ['docs', BESIDE],
      [SUPERAGENT, `${open} Sync.`],
      ['sync', `${open} you.`]
    ] as const) {
      const says = looksIn(journey, botId)
      const said = { title: `See what ${botId} can do about it`, link: ISSUE }
      await expect(says(said)).rejects.toThrow(told)
      expect(openIn(botId)).toEqual([])
      await says(said)
      expect(openIn(botId)).toHaveLength(1)
    }
    // Another look is told again: it cannot know what an earlier one was.
    await expect(
      suggestsIn(journey, 'docs', { title: 'See what else there is', link: ISSUE })
    ).rejects.toMatchObject({ message: BESIDE })
    // Nobody proved them one, so each stays in front of the owner.
    await journey.at(on(1, 8, 1))
    expect([openIn('docs').length, openIn(SUPERAGENT).length, openIn('sync').length]).toEqual([
      1, 1, 1
    ])
  })

  it('counts only when it is the owner’s: one for somebody else is told to nobody', async () => {
    await opened('sync', 'docs')
    const theirs = journey.items.add(
      {
        ownerBotId: 'sync',
        chatId: 'team-chat',
        source: { kind: 'home', title: null },
        title: 'Fix the lease for a teammate',
        status: 'working',
        links: [{ kind: 'url', ref: ISSUE }],
        actsForAccounts: ['account-1']
      },
      { kind: 'bot', botId: 'sync', chatId: 'team-chat' }
    )
    await suggestsIn(journey, SUPERAGENT, { title: 'Fix the lost lease', link: ISSUE })
    await journey.at(on(1, 8, 1))
    const [proposal] = openIn(SUPERAGENT)
    expect(proposal).toMatchObject({ state: 'presented' })
    await accepts(proposal!.id, SUPERAGENT)
    // It starts under the owner's own item, not as covered by work they were never told of.
    expect(journey.goals.proposal(proposal!.id)).toMatchObject({
      state: 'accepted',
      coveredItemUid: null
    })
    expect(itemsIn(journey, SUPERAGENT)).toMatchObject([{ status: 'working' }])
    expect(journey.items.get(theirs.uid)).toMatchObject({ status: 'working' })
  })

  it('may be suggested once it is done, and another issue at any time', async () => {
    await opened('sync', 'docs')
    const item = worksOn(journey, 'sync', 'Fix the lost lease', [{ kind: 'url', ref: ISSUE }])
    await suggestsIn(journey, 'docs', { title: 'Read the next issue', link: `${ISSUE}0` })
    journey.items.ownerStatus({ uids: [item.uid], to: 'done' }, { kind: 'owner' })
    await suggestsIn(journey, 'docs', { title: 'Look at the lease again', link: ISSUE })
    expect(openIn('docs')).toHaveLength(2)
  })

  it('is not proposed by a goal either, whose finding cites it', async () => {
    await opened('sync', 'docs')
    worksOn(journey, 'sync', 'Fix the lost lease', [{ kind: 'url', ref: ISSUE }])
    const goal = await journey.goal(
      { title: 'Watch issues', intent: 'Say what waits.' },
      {},
      'docs'
    )
    const finding = foundIn(journey.goals, { ...goal, botId: 'docs' }, { url: ISSUE }, Date.now())
    const drafts = (title: string) =>
      journey.call(
        'bots.proposals.draft',
        { callerSessionId: 'home-docs', ...proposalInput(goal.id, [finding], { title }) },
        { kind: 'local-cli' }
      )
    await expect(drafts('Repair the lease')).rejects.toMatchObject({ message: COVERED })
    await expect(drafts('Look at the lease')).rejects.toMatchObject({ message: BESIDE })
    expect(openIn('docs')).toEqual([])
    await drafts('Look at the lease')
    expect(openIn('docs')).toMatchObject([{ title: 'Look at the lease' }])
  })

  it('ends a proposal made before it, and says where it went', async () => {
    await opened('sync', 'docs')
    const suggestion = await suggestsIn(journey, 'docs', { title: 'Fix the lease', link: ISSUE })
    const { id } = journey.goals.proposalOfSuggestion('docs', suggestion)!
    const item = worksOn(journey, 'sync', 'Fix the lost lease', [{ kind: 'url', ref: ISSUE }])
    await journey.at(on(1, 8, 1))
    expect(journey.goals.proposal(id)).toMatchObject({
      state: 'withdrawn',
      coveredItemUid: item.uid
    })
    expect(upNext('docs')).toEqual([])
    expect(briefingsIn(journey)).toEqual([])
    // Nobody passed on it, so nothing is learned from it.
    expect(journey.goals.owedFeedback('docs')).toEqual([])
  })
})

describe('what waits for the owner’s answer already', () => {
  it('is not brought by a second bot, which is told only that', async () => {
    await opened('api', 'docs')
    await suggestsIn(journey, 'api', { title: 'Review the lease fix', link: PULL })
    await expect(
      suggestsIn(journey, 'docs', { title: 'Review pull request 12', link: `${PULL}/files` })
    ).rejects.toMatchObject({ message: COVERED })
    expect([openIn('api').length, openIn('docs').length]).toEqual([1, 0])
    // Another page of one pull request is that pull request.
    expect(openIn('api')[0]!.links).toEqual([PULL])
    await expect(
      suggestsIn(journey, SUPERAGENT, { title: 'Review pull request 12', link: PULL })
    ).rejects.toThrow('Api already brought this to your owner: "Review the lease fix".')
  })

  it.each([
    ['a credential in its title', { title: `Use ${'gh'}p_${'a1B2'.repeat(9)} there` }],
    ['a token in its link', { link: 'https://ci.example.com/run/7?access_token=abc123' }],
    ['a link that is a script', { link: 'javascript:void(0)' }],
    ['a link into the computer', { link: 'file:///etc/hosts' }]
  ])('is not touched by a suggestion that is refused for %s', async (_what, over) => {
    await opened('api', 'docs')
    // The same work, so what the second one saw would be kept with the first.
    const failed = { link: 'https://ci.example.com/run/7', workKind: 'change' } as const
    await suggestsIn(journey, 'api', { title: 'Look at the failed run', ...failed })
    const kept = vi.spyOn(journey.goals, 'keepProposalLinks')
    const said = { title: 'Read the run', ...failed, ...over }
    await expect(suggestsIn(journey, 'docs', said)).rejects.toThrow()
    expect(kept).not.toHaveBeenCalled()
    expect(openIn('api')[0]!.links).toEqual(['https://ci.example.com/run/7'])
    expect([openIn('docs'), upNext('docs')]).toEqual([[], []])
  })

  it('stays listed when its own bot says it again', async () => {
    await opened('api')
    const first = await suggestsIn(journey, 'api', { title: 'Review the lease fix', link: PULL })
    const again = await suggestsIn(journey, 'api', { title: 'Review the lease fix', link: PULL })
    expect(again).toBe(first)
    expect(openIn('api')).toHaveLength(1)
  })
})

describe('what two bots brought before a host looked for the first', () => {
  /** Two bots' proposals of one thing, and a third of another. */
  async function twice(): Promise<{ api: string; docs: string; other: string }> {
    await opened('api', 'docs')
    const api = proposesIn(journey, 'api', 'Review the lease fix')
    const other = proposesIn(journey, 'api', 'Fix the slow query')
    const docs = proposesIn(journey, 'docs', 'Review pull request 12')
    madeAbout(api, PULL)
    madeAbout(docs, `${PULL}/files`)
    return { api, docs, other }
  }

  it('is one row of a briefing too short for a run to arrange', async () => {
    const { api, docs, other } = await twice()
    await journey.at(on(1, 8, 1))
    expect(journey.runs().filter(({ title }) => title === 'Briefing')).toEqual([])
    const [briefing] = briefingsIn(journey)
    expect(briefing!.rows.map(({ id, also }) => [id, also?.map((ref) => ref.id)])).toEqual(
      expect.arrayContaining([
        [api, [docs]],
        [other, undefined]
      ])
    )
    expect(briefing!.rows).toHaveLength(2)
  })

  it.each([
    ['fails', () => 'Sorry, no.'],
    ['misses it', arranges((ref) => ({ rank: [ref('Review pull request 12'), ref('Fix a typo')] }))]
  ])('is one row when the run that arranges it %s', async (_how, reply) => {
    const { api, docs } = await twice()
    proposesIn(journey, 'docs', 'Fix a typo')
    journey.answerWith(reply)
    await journey.at(on(1, 7, 45))
    await journey.at(on(1, 8, 1))
    expect(journey.runs().filter(({ title }) => title === 'Briefing')).toHaveLength(1)
    const [briefing] = briefingsIn(journey)
    const rows = [...briefing!.rows, ...briefing!.more]
    expect(rows).toHaveLength(3)
    const one = rows.find(({ also }) => also)!
    expect([one.id, ...one.also!.map(({ id }) => id)].toSorted()).toEqual([api, docs].toSorted())
  })

  it('starts one item, however the two are said yes to at once', async () => {
    const { api, docs } = await twice()
    await journey.at(on(1, 8, 1))
    // Two cards open on two devices, each showing only one of them.
    const answers = await Promise.all([accepts(api, 'api'), accepts(docs, 'docs')])
    await journey.settle()
    expect(answers.map(({ handled }) => handled).toSorted()).toEqual([false, true])
    expect([...itemsIn(journey, 'api'), ...itemsIn(journey, 'docs')]).toHaveLength(1)
    const lost = answers.find(({ handled }) => handled)!.proposal
    expect(lost.state).toBe('withdrawn')
  })

  const secondYes = (id: string, openItems: OpenItems) =>
    journey.goals.respond(
      'docs',
      id,
      'accept',
      { kind: 'owner', device: 'desktop' },
      false,
      Date.now(),
      { openItems }
    )
  const covered = (by: string) => ({
    ok: true,
    handled: true,
    proposal: { state: 'withdrawn', mergedInto: by }
  })

  it.each([
    ['the same instant', 0],
    ['before that read began, by a clock that went back', -5000]
  ])(
    'starts one item when the second yes read the items before the first was given, at %s',
    async (_when, skew) => {
      const { api, docs } = await twice()
      await journey.at(on(1, 8, 1))
      const openItems = { mark: journey.goals.startMark(), items: [] }
      vi.setSystemTime(Date.now() + skew)
      await accepts(api, 'api')
      vi.setSystemTime(Date.now() - skew)
      expect(itemsIn(journey, 'api')).toHaveLength(1)
      expect(journey.goals.proposal(docs)).toMatchObject({ state: 'presented' })
      expect(secondYes(docs, openItems)).toMatchObject(covered(api))
    }
  )

  it('starts one item when the first one’s was made while the second yes read them', async () => {
    const { api, docs } = await twice()
    await journey.at(on(1, 8, 1))
    // Said yes to, and its item still owed.
    journey.goals.respond('api', api, 'accept', { kind: 'owner', device: 'desktop' }, false)
    const openItems = { mark: journey.goals.startMark(), items: [] }
    // It is made only now, after those items were read, and nothing is owed any more.
    await journey.at(on(1, 8, 2))
    expect(journey.goals.proposal(api)).toMatchObject({ state: 'accepted', startOwed: false })
    expect(itemsIn(journey, 'api')).toHaveLength(1)
    expect(secondYes(docs, openItems)).toMatchObject(covered(api))
  })

  it('starts one item while the first one’s is still owed', async () => {
    const { api, docs } = await twice()
    await journey.at(on(1, 8, 1))
    journey.goals.respond('api', api, 'accept', { kind: 'owner', device: 'desktop' }, false)
    // Counted before those items were read, and in none of them yet.
    const openItems = { mark: journey.goals.startMark(), items: [] }
    expect(journey.goals.proposal(api)).toMatchObject({ state: 'accepted', startOwed: true })
    expect(secondYes(docs, openItems)).toMatchObject(covered(api))
  })

  it('starts one item when the first yes came between the count and the items read', async () => {
    const { api, docs } = await twice()
    await journey.at(on(1, 8, 1))
    const read = journey.items.openLinks.bind(journey.items)
    vi.spyOn(journey.items, 'openLinks').mockImplementationOnce((query) => {
      const rows = read(query)
      // Given and begun in the moment after the items were read, so they show none of it.
      journey.goals.respond('api', api, 'accept', { kind: 'owner', device: 'desktop' }, false)
      journey.goals.itemStarted(api)
      return rows
    })
    expect(await accepts(docs, 'docs')).toMatchObject({
      handled: true,
      proposal: { state: 'withdrawn' }
    })
    expect(journey.goals.proposal(docs)).toMatchObject({ mergedInto: api })
    expect(itemsIn(journey, 'docs')).toEqual([])
  })

  it('starts nothing when a bot made its own item after the yes was taken', async () => {
    const { api } = await twice()
    await journey.at(on(1, 8, 1))
    // Taken, with nothing open; its item is made in another write, and another file.
    const readOnce = vi.spyOn(journey.items, 'openLinks').mockReturnValueOnce([])
    const item = worksOn(journey, 'docs', 'Review it over', [{ kind: 'url', ref: PULL }])
    expect(await accepts(api, 'api')).toMatchObject({
      handled: true,
      proposal: { state: 'withdrawn' }
    })
    expect(readOnce).toHaveBeenCalled()
    expect(itemsIn(journey, 'api')).toEqual([])
    expect(journey.goals.proposal(api)).toMatchObject({ coveredItemUid: item.uid })
  })

  it('starts one item from a row and a plan confirmed at once', async () => {
    const { api, docs } = await twice()
    await journey.at(on(1, 8, 1))
    const planId = await plans([api])
    await Promise.all([confirms(planId), accepts(docs, 'docs')])
    await journey.settle()
    expect([...itemsIn(journey, 'api'), ...itemsIn(journey, 'docs')]).toHaveLength(1)
  })

  it('is refused twice in one plan', async () => {
    const { api, docs } = await twice()
    await journey.at(on(1, 8, 1))
    // Taken apart again, as two briefings would have held them.
    within((db) => db.prepare('UPDATE goal_proposals SET merged_into = NULL').run())
    await expect(plans([api, docs])).rejects.toThrow(/about the same thing/)
  })
})

describe('a yes to what is under way by then', () => {
  /** A bot takes it up in the moment between the briefing and its owner's yes. */
  async function overtaken() {
    await opened('api', 'sync')
    await suggestsIn(journey, 'api', { title: 'Fix the lease', link: ISSUE })
    const other = proposesIn(journey, 'api', 'Fix the slow query')
    await journey.at(on(1, 8, 1))
    const id = openIn('api').find(({ title }) => title === 'Fix the lease')!.id
    const item = worksOn(journey, 'sync', 'Fix the lost lease', [{ kind: 'url', ref: ISSUE }])
    return { id, other, item }
  }

  it('starts nothing, and points at the item that does it', async () => {
    const { id, item } = await overtaken()
    expect(await accepts(id, 'api')).toMatchObject({
      handled: true,
      proposal: { state: 'withdrawn' }
    })
    await journey.settle()
    expect(itemsIn(journey, 'api')).toEqual([])
    const { proposals } = await journey.call<{ proposals: GoalProposalView[] }>(
      'bots.proposals.list',
      { botId: 'api', ids: [id] }
    )
    expect(proposals[0]!.coveredBy).toEqual({ itemUid: item.uid, botId: 'sync' })
  })

  it('stops a plan before any of it is carried out', async () => {
    const { id, other } = await overtaken()
    const planId = await plans([other, id])
    const { outcome } = await confirms(planId)
    expect(outcome).toBe('changed')
    expect(itemsIn(journey, 'api')).toEqual([])
    expect([id, other].map((each) => journey.goals.proposal(each)!.state)).toEqual([
      'withdrawn',
      'presented'
    ])
  })

  it.each(['a row', 'a plan'])(
    'starts nothing from %s while the items can’t be read, and waits for its owner',
    async (where) => {
      const { id, other } = await overtaken()
      const planId = where === 'a plan' ? await plans([other]) : ''
      const yes = () => (planId ? confirms(planId) : accepts(id, 'api'))
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const busy = vi.spyOn(journey.items, 'openLinks').mockImplementation(() => {
        throw new Error('SQLITE_BUSY')
      })
      await expect(yes()).rejects.toMatchObject({
        data: { botFailure: { code: 'proposalItemsUnread' } }
      })
      expect(itemsIn(journey, 'api')).toEqual([])
      expect([id, other].map((each) => journey.goals.proposal(each)!.state)).toEqual([
        'presented',
        'presented'
      ])
      busy.mockRestore()
      warned.mockRestore()
      // Read again, each gets the answer it would have had.
      await yes()
      expect(itemsIn(journey, 'api')).toHaveLength(planId ? 1 : 0)
      expect(journey.goals.proposal(planId ? other : id)!.state).toBe(
        planId ? 'accepted' : 'withdrawn'
      )
    }
  )

  it('is answered without asking GitHub anything', async () => {
    await opened('api')
    const run = runFailed('acme/api', 7, { tests: [SAVED_SIZE] })
    await suggestsIn(journey, 'api', { title: 'Fix the window size test', link: run })
    await journey.at(on(1, 8, 1))
    const { id } = openIn('api')[0]!
    // Others are open by now, about runs nobody read yet.
    worksOn(journey, 'api', 'Look at another run', [
      { kind: 'url', ref: runFailed('acme/api', 8, { tests: ['account > signs in'] }) }
    ])
    const asked = vi.spyOn(journeyEdges.githubAnswers, 'has')
    expect(await accepts(id, 'api')).toMatchObject({ handled: false })
    expect(asked).not.toHaveBeenCalled()
  })
})

it('is not brought once an item took it up while that very minute asked GitHub', async () => {
  await opened('api', 'sync')
  await suggestsIn(journey, 'api', { title: 'Fix the lease', link: ISSUE })
  proposesIn(journey, 'api', 'Fix the slow query')
  journeyEdges.githubAnswers.set('acme/sync/issues/15', { number: 15, state: 'open' })
  const answers = journeyEdges.githubAnswers
  const get = answers.get.bind(answers)
  let taken = false
  vi.spyOn(answers, 'get').mockImplementation((what) => {
    if (!taken && what === 'acme/sync/issues/15') {
      taken = true
      worksOn(journey, 'sync', 'Fix the lost lease', [{ kind: 'url', ref: ISSUE }])
    }
    return get(what)
  })
  await journey.at(on(1, 8, 1))
  expect(taken).toBe(true)
  expect(briefingsIn(journey).map(({ rows }) => rows.map(({ title }) => title))).toEqual([
    ['Fix the slow query']
  ])
})

it('starts what only its text links, whatever is open on that page', async () => {
  await opened('api', 'docs')
  await suggestsIn(journey, 'api', { title: 'Look at the lease', link: PULL })
  const { id } = openIn('api')[0]!
  // As the update that gave proposals their links leaves an old one: shown, and proof of nothing.
  within((db) =>
    db.prepare('UPDATE goal_proposals SET scope_key = NULL, links_weak = 1 WHERE id = ?').run(id)
  )
  await journey.at(on(1, 8, 1))
  // Called the same too, so a link that proved anything would make them one.
  worksOn(journey, 'docs', 'Look at the lease', [{ kind: 'url', ref: PULL }])
  expect(await accepts(id, 'api')).toMatchObject({ handled: false })
  const [item] = itemsIn(journey, 'api')
  expect(item).toMatchObject({ title: 'Look at the lease', status: 'working' })
  expect(journey.items.links(item!.uid)).toEqual([])
})

describe('what was merged or closed since', () => {
  const settled = (id: string) => journey.goals.proposal(id)!.state

  it.each([
    ['merged', PULL, 12, true],
    ['closed', 'https://github.com/acme/api/issues/13', 13, false]
  ])('is no longer proposed once it is %s', async (_how, link, number, merged) => {
    await opened('api')
    const suggestion = await suggestsIn(journey, 'api', { title: 'Look at it', link })
    const { id } = journey.goals.proposalOfSuggestion('api', suggestion)!
    await journey.at(on(0, 11))
    expect(openIn('api')).toMatchObject([{ id }])
    const briefings = briefingsIn(journey).length
    closedOnGitHub('acme/api', number, on(0, 11, 30), { merged })
    await journey.at(on(0, 12))
    expect(settled(id)).toBe('withdrawn')
    expect(upNext('api')).toEqual([])
    await journey.at(on(1, 8, 1))
    expect(briefingsIn(journey)).toHaveLength(briefings)
    // So nobody has to propose closing it.
    expect(journey.badge()).toBe(0)
  })

  it('takes the item that asked about it along, with the reason on it', async () => {
    // Without a Superagent, a proposal asks on an item of its own.
    journey = openJourney([bot('api')])
    await journey.minute()
    await suggestsIn(journey, 'api', { title: 'Review the lease fix', link: PULL })
    await journey.at(on(1, 9, 1))
    const [asking] = itemsIn(journey, 'api')
    expect(asking).toMatchObject({ status: 'needs_you', title: 'Review the lease fix' })
    closedOnGitHub('acme/api', 12, on(1, 10), { merged: true })
    await journey.at(on(1, 11))
    const [closed] = itemsIn(journey, 'api')
    expect(closed).toMatchObject({ uid: asking!.uid, status: 'canceled' })
    expect(JSON.stringify(journey.items.events(asking!.uid, 0, 50))).toContain(
      'acme/api#12 was merged.'
    )
    expect(journey.badge()).toBe(0)
  })

  it('may be proposed after that, and work already begun goes on', async () => {
    await opened('api')
    closedOnGitHub('acme/api', 12, on(0, 9), { merged: true })
    const suggestion = await suggestsIn(journey, 'api', { title: 'Write up the fix', link: PULL })
    const { id } = journey.goals.proposalOfSuggestion('api', suggestion)!
    await journey.at(on(1, 8, 1))
    expect(settled(id)).toBe('presented')
    await accepts(id, 'api')
    closedOnGitHub('acme/api', 12, on(1, 9), { merged: true })
    await journey.at(on(1, 9, 30))
    expect(settled(id)).toBe('accepted')
    expect(itemsIn(journey, 'api')).toMatchObject([{ status: 'working' }])
  })

  it('waits when GitHub can’t say', async () => {
    await opened('api')
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const suggestion = await suggestsIn(journey, 'api', { title: 'Look at it', link: PULL })
    await journey.at(on(0, 12))
    expect(openIn('api')).toMatchObject([{ suggestionId: suggestion }])
    warned.mockRestore()
  })
})

describe('one failing test in many runs', () => {
  it('is one proposal, with every run as evidence', async () => {
    await opened('ci', 'web')
    const runs = [7, 8, 9].map((run) =>
      runFailed('acme/api', run, { tests: [SAVED_SIZE], job: `unit (${run})` })
    )
    await suggestsIn(journey, 'ci', { title: 'Fix the window size test', link: runs[0]! })
    for (const [botId, link] of [
      ['ci', runs[1]!],
      ['web', runs[2]!]
    ] as const) {
      await suggestsIn(journey, botId, { title: `Fix the run at ${link.slice(-2)}`, link }).catch(
        () => undefined
      )
    }
    expect([openIn('ci').length, openIn('web').length]).toEqual([1, 0])
    expect(openIn('ci')[0]!.links).toEqual(runs)
  })

  it('is kept apart from another test, and from runs that lost their runner', async () => {
    await opened('ci')
    await suggestsIn(journey, 'ci', {
      title: 'Fix the window size test',
      link: runFailed('acme/api', 7, { tests: [SAVED_SIZE] })
    })
    await suggestsIn(journey, 'ci', {
      title: 'Fix the worktree test',
      link: runFailed('acme/api', 8, { tests: ['worktrees > sweeps old ones'] })
    })
    await suggestsIn(journey, 'ci', {
      title: 'Free up a runner',
      link: runFailed('acme/api', 9, { step: null, lostRunner: true })
    })
    expect(openIn('ci')).toHaveLength(3)
    await expect(
      suggestsIn(journey, 'ci', {
        title: 'Look at the run that stopped',
        link: runFailed('acme/api', 10, { step: null, lostRunner: true })
      })
    ).rejects.toThrow('You already brought this to your owner: "Free up a runner".')
  })

  it.each([
    ['name no test', { step: 'Install' }],
    ['were cancelled', { step: null, conclusion: 'cancelled' }],
    ['failed in no step', { step: null }]
  ])('is as many as there are runs when they %s', async (_how, run) => {
    await opened('ci', 'web')
    const links = [7, 8].map((id) => runFailed('acme/api', id, run))
    await suggestsIn(journey, 'ci', { title: 'Look at the red run', link: links[0]! })
    await suggestsIn(journey, 'web', { title: 'Look at the red run', link: links[1]! })
    expect([...openIn('ci'), ...openIn('web')].map((proposal) => proposal.links)).toEqual(
      links.map((link) => [link])
    )
    // Two rows of a briefing, and two items when both are said yes to.
    await journey.at(on(1, 8, 1))
    expect(briefingsIn(journey)[0]!.rows.map(({ also }) => also)).toEqual([undefined, undefined])
    await accepts(openIn('ci')[0]!.id, 'ci')
    expect(await accepts(openIn('web')[0]!.id, 'web')).toMatchObject({ handled: false })
  })

  it('is covered by the item that already fixes it', async () => {
    await opened('ci', 'web')
    const first = runFailed('acme/api', 7, { tests: [SAVED_SIZE] })
    worksOn(journey, 'ci', 'Fix the window size test', [{ kind: 'url', ref: first }])
    await expect(
      suggestsIn(journey, 'web', {
        title: 'Look into the red run',
        link: runFailed('acme/api', 8, { tests: [SAVED_SIZE] })
      })
    ).rejects.toMatchObject({ message: COVERED })
  })

  const DAY = 24 * 60 * 60 * 1000
  const redRun = (id: number) => ({
    title: 'Look into the red run',
    link: runFailed('acme/api', id, { tests: [SAVED_SIZE] })
  })
  const fixes = (id: number) => ({ ...redRun(id), title: 'Fix the window size test' })

  it('is news again once it did not fail for days', async () => {
    await opened('ci', 'web')
    const first = Date.now()
    await suggestsIn(journey, 'ci', fixes(7))
    vi.setSystemTime(first + CI_FAILURE_WINDOW_MS - 60_000)
    await expect(suggestsIn(journey, 'web', redRun(8))).rejects.toMatchObject({ message: COVERED })
    // It failed again just now, so the days begin again.
    vi.setSystemTime(Date.now() + CI_FAILURE_WINDOW_MS - 60_000)
    await expect(suggestsIn(journey, 'web', redRun(9))).rejects.toMatchObject({ message: COVERED })
    vi.setSystemTime(Date.now() + CI_FAILURE_WINDOW_MS + 60_000)
    await suggestsIn(journey, 'web', redRun(10))
    expect(openIn('web')).toHaveLength(1)
  })

  it('is not news, nor kept going, by naming its old run again', async () => {
    await opened('ci', 'web')
    const first = Date.now()
    const old = fixes(7)
    await suggestsIn(journey, 'ci', old)
    vi.setSystemTime(first + 2 * DAY)
    await expect(
      suggestsIn(journey, 'web', { title: 'Look into the red run', link: old.link })
    ).rejects.toMatchObject({ message: COVERED })
    expect(openIn('ci')[0]!.seenAt).toBe(first)
    // Four days after it last failed, another failure of it is another episode.
    vi.setSystemTime(first + 4 * DAY)
    await suggestsIn(journey, 'web', redRun(8))
    expect(openIn('web')).toHaveLength(1)
  })

  it('goes by the same days for its own bot, in a title it used before', async () => {
    await opened('ci')
    const first = Date.now()
    const id = await suggestsIn(journey, 'ci', fixes(7))
    vi.setSystemTime(first + 4 * DAY)
    journey.runtime.lookAround.update('ci', (state) => ({
      state: resolve(state, id, 'replaced', Date.now()).state,
      result: null
    }))
    await suggestsIn(journey, 'ci', fixes(8))
    expect(openIn('ci').map(({ links }) => links)).toEqual([[fixes(7).link], [fixes(8).link]])
  })

  it('is started again when the item for it is from an earlier episode', async () => {
    await opened('ci', 'web')
    const first = Date.now()
    worksOn(journey, 'ci', 'Fix the window size test', [{ kind: 'url', ref: fixes(7).link }])
    vi.setSystemTime(first + 2 * DAY)
    await expect(suggestsIn(journey, 'web', redRun(8))).rejects.toMatchObject({ message: COVERED })
    vi.setSystemTime(first + 4 * DAY)
    await suggestsIn(journey, 'web', redRun(9))
    expect(openIn('web')).toHaveLength(1)
  })
})

describe('two pieces of work that only look the same', () => {
  it('stay two when a title is used for two pull requests', async () => {
    await opened('api')
    const title = 'Review the open change'
    await suggestsIn(journey, 'api', { title, link: PULL })
    await suggestsIn(journey, 'api', { title, link: 'https://github.com/acme/api/pull/13' })
    expect(openIn('api').map(({ title: said }) => said)).toEqual([title, title])
    expect(
      openIn('api')
        .flatMap(({ links }) => links)
        .toSorted()
    ).toEqual([PULL, 'https://github.com/acme/api/pull/13'])
  })

  it('stay two when one reviews a pull request and the other fixes it', async () => {
    await opened('api', 'docs')
    await suggestsIn(journey, 'api', { title: 'Look at #12', link: PULL, workKind: 'review' })
    await suggestsIn(journey, 'api', { title: 'Look at #12', link: PULL, workKind: 'change' })
    await suggestsIn(journey, 'docs', { title: 'Answer the question on #12', link: PULL })
    const kinds = [...openIn('api'), ...openIn('docs')].map(({ workKind }) => workKind)
    expect(kinds.toSorted()).toEqual(['change', 'reply', 'review'])
    await journey.at(on(1, 8, 1))
    expect(briefingsIn(journey)[0]!.rows).toHaveLength(3)
    // Nor does a yes to one take the other's place.
    for (const { id, botId } of [...openIn('api'), ...openIn('docs')]) {
      expect(await accepts(id, botId)).toMatchObject({ handled: false })
    }
    expect([...itemsIn(journey, 'api'), ...itemsIn(journey, 'docs')]).toHaveLength(3)
  })

  it('stay two when the Superagent hands one thing to two bots', async () => {
    await opened('api', 'docs')
    await suggestsIn(journey, SUPERAGENT, { title: 'Read #12', link: PULL, assign: 'Api' })
    await suggestsIn(journey, SUPERAGENT, { title: 'Read #12 too', link: PULL, assign: 'Docs' })
    const assigned = openIn(SUPERAGENT).map(({ assigneeBotId }) => assigneeBotId)
    expect(assigned.toSorted()).toEqual(['api', 'docs'])
    await journey.at(on(1, 8, 1))
    expect(briefingsIn(journey)[0]!.rows).toHaveLength(2)
  })
})

it('gives an accepted proposal’s item its links, so it is found again and its merge is told', async () => {
  journey = openJourney([bot('api'), bot('docs')])
  closedOnGitHub('acme/api', 12, on(0, 9))
  await journey.minute()
  await suggestsIn(journey, 'api', { title: 'Review the lease fix', link: PULL })
  await journey.at(on(1, 9, 1))
  await accepts(openIn('api')[0]!.id, 'api')
  await journey.settle()
  const [item] = itemsIn(journey, 'api')
  expect(journey.items.links(item!.uid)).toMatchObject([{ kind: 'pr', ref: 'acme/api#12' }])
  await expect(
    suggestsIn(journey, 'docs', { title: 'Review pull request 12', link: PULL })
  ).rejects.toMatchObject({ message: COVERED })
})
