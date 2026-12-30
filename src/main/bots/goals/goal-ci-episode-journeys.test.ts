// One failure of a workflow, however its runs come up: a few days either way are one episode of it, what was
// read too long ago holds nothing back, and only a test a runner named makes two runs one.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GoalProposalView } from '../../../shared/bots/bot-goal-views'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { runFailed } from './goal-journey-github.test-fixture'
import { journeyEdges } from './goal-journey-host.test-fixture'
import {
  bot,
  itemsIn,
  looksThrough,
  startsIn,
  suggestsIn,
  superagent,
  upNextOf,
  worksOn
} from './goal-rollup-journey.test-fixture'
import { readOpenItems } from './goal-open-work'
import { ciFailureTarget } from './goal-target'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const FIXES = 'Fix the window size test'
const READS = 'Look into the red run'

let journey: Journey
afterEach(() => {
  vi.restoreAllMocks()
  journey.close()
})

async function opened(...ids: string[]): Promise<number> {
  journey = openJourney([superagent(), ...ids.map((id) => bot(id))])
  await journey.minute()
  return Date.now()
}
const failedAt = (run: number, at: number): string =>
  runFailed('acme/api', run, { tests: ['settings window > opens at the saved size'], at })
const openIn = (botId: string) =>
  journey.goals.listProposals(botId, { states: ['candidate', 'queued', 'presented'] })
const accepts = (botId: string, id: string) =>
  journey.call<{ handled: boolean; proposal: GoalProposalView }>('bots.proposals.respond', {
    botId,
    proposalId: id,
    response: 'accept'
  })
/** As a briefing leaves it. */
const isShown = (id: string, at: number) =>
  journey.goals['db']
    .prepare("UPDATE goal_proposals SET state = 'presented', presented_at = ? WHERE id = ?")
    .run(at, id)
const isCovered = { message: expect.stringContaining('This is already covered') }

describe('a failure read after a later one of it', () => {
  it.each([
    [2, 'is the same'],
    [4, 'is another episode']
  ])('%d days older %s, beside what is only suggested', async (days) => {
    const now = await opened('ci', 'web')
    await suggestsIn(journey, 'ci', { title: FIXES, link: failedAt(9, now) })
    const older = suggestsIn(journey, 'web', { title: READS, link: failedAt(7, now - days * DAY) })
    await (days === 2 ? expect(older).rejects.toMatchObject(isCovered) : older)
    expect(openIn('web')).toHaveLength(days === 2 ? 0 : 1)
    // Its own time, though it was read just now.
    expect(openIn('ci')[0]!.seenAt).toBe(now)
    expect(openIn('web').map(({ seenAt }) => seenAt)).toEqual(days === 2 ? [] : [now - 4 * DAY])
  })

  it.each([
    [2, 'is the same'],
    [4, 'is another episode']
  ])('%d days older %s, beside an item that is on it', async (days) => {
    const now = await opened('ci', 'web')
    worksOn(journey, 'ci', FIXES, [{ kind: 'url', ref: failedAt(9, now) }])
    const older = suggestsIn(journey, 'web', { title: READS, link: failedAt(7, now - days * DAY) })
    await (days === 2 ? expect(older).rejects.toMatchObject(isCovered) : older)
    expect(openIn('web')).toHaveLength(days === 2 ? 0 : 1)
  })

  it('stays two to its own bot, in the same words', async () => {
    const now = await opened('ci')
    await suggestsIn(journey, 'ci', { title: FIXES, link: failedAt(9, now) })
    await suggestsIn(journey, 'ci', { title: FIXES, link: failedAt(7, now - 4 * DAY) })
    expect(openIn('ci')).toHaveLength(2)
  })
})

describe('a failure seen again', () => {
  it.each([
    [2, 'is what they passed on', 0],
    [4, 'is another episode, and is brought to them', 1]
  ])('%d days after its owner passed on it %s', async (days, _what, brought) => {
    const now = await opened('ci')
    await suggestsIn(journey, 'ci', { title: FIXES, link: failedAt(9, now) })
    const proposalId = openIn('ci')[0]!.id
    isShown(proposalId, now)
    const answer = { botId: 'ci', proposalId, response: 'less_like_this' }
    await journey.call('bots.proposals.respond', answer)
    expect(openIn('ci')).toEqual([])
    const later = now + days * DAY
    vi.setSystemTime(later)
    await suggestsIn(journey, 'ci', { title: FIXES, link: failedAt(12, later) })
    expect(openIn('ci')).toHaveLength(brought)
  })

  it('is no later for a run that does not say when it failed', async () => {
    const now = await opened('ci')
    await suggestsIn(journey, 'ci', { title: FIXES, link: failedAt(9, now) })
    const { id } = openIn('ci')[0]!
    const untimed = 'https://github.com/acme/api/actions/runs/12'
    const link = { url: untimed, at: null, botId: 'ci' }
    journey.goals.keepProposalLinks(id, [link], now + 2 * DAY)
    expect(journey.goals.proposal(id)).toMatchObject({
      seenAt: now,
      links: [expect.stringContaining('/runs/9'), untimed]
    })
  })
})

describe('a yes to one run of it', () => {
  /** A proposal on one run, and an item made on another just as its owner says yes. */
  async function overtaken(days: number) {
    const now = await opened('ci', 'web')
    await suggestsIn(journey, 'ci', { title: FIXES, link: failedAt(9, now) })
    const { id } = openIn('ci')[0]!
    const other = worksOn(journey, 'web', FIXES, [
      { kind: 'url', ref: failedAt(7, now - days * DAY) }
    ])
    await readOpenItems(journey.runtime, { ask: true })
    isShown(id, now)
    return { id, other }
  }

  it('starts nothing when an item made in that moment is on another run of it', async () => {
    const { id, other } = await overtaken(2)
    const missed = vi.spyOn(journey.items, 'openLinks').mockReturnValueOnce([])
    expect(await accepts('ci', id)).toMatchObject({ handled: true })
    expect(missed).toHaveBeenCalled()
    expect(itemsIn(journey, 'ci')).toEqual([])
    expect(journey.goals.proposal(id)).toMatchObject({ coveredItemUid: other.uid })
  })

  it('starts when that run is of an episode days before', async () => {
    const { id } = await overtaken(4)
    vi.spyOn(journey.items, 'openLinks').mockReturnValueOnce([])
    expect(await accepts('ci', id)).toMatchObject({ handled: false })
    expect(itemsIn(journey, 'ci')).toMatchObject([{ status: 'working' }])
  })

  it('goes by nothing it read of the other too long ago', async () => {
    const { id } = await overtaken(0)
    vi.setSystemTime(Date.now() + 31 * 60_000)
    const asked = vi.spyOn(journeyEdges.githubAnswers, 'has')
    expect(await accepts('ci', id)).toMatchObject({ handled: false })
    expect(asked).not.toHaveBeenCalled()
    expect(itemsIn(journey, 'ci')).toMatchObject([{ status: 'working' }])
  })

  it('goes by it while that is known', async () => {
    const { id } = await overtaken(0)
    vi.setSystemTime(Date.now() + 29 * 60_000)
    expect(await accepts('ci', id)).toMatchObject({ handled: true })
    expect(itemsIn(journey, 'ci')).toEqual([])
  })
})

describe('a run that was run again', () => {
  const SAVED_SIZE = 'settings window > opens at the saved size'
  const SIGNS_IN = 'account > signs in'
  /** The run's own address, whichever attempt it shows. */
  const run = (tests: string[], at: number): string =>
    runFailed('acme/api', 9, { tests, at }).replace(/\/job\/.*/, '')
  const again: [string, string, number][] = [
    ['another test failed', SIGNS_IN, 1],
    ['the same test failed days later', SAVED_SIZE, 4]
  ]

  it.each(again)('is new where %s, beside an item on its address', async (_how, test, days) => {
    const now = await opened('ci', 'web')
    const link = run([SAVED_SIZE], now)
    await suggestsIn(journey, 'ci', { title: FIXES, link })
    const { id } = openIn('ci')[0]!
    isShown(id, now)
    expect(await accepts('ci', id)).toMatchObject({ handled: false })
    const later = now + days * DAY
    await journey.at(later)
    await suggestsIn(journey, 'web', { title: FIXES, link: run([test], later) })
    // What the item was started for is what that run showed then.
    expect(openIn('web')).toMatchObject([
      { seenAt: later, scopeKey: expect.stringContaining(test) }
    ])
    isShown(openIn('web')[0]!.id, later)
    expect(await accepts('web', openIn('web')[0]!.id)).toMatchObject({ handled: false })
    expect(itemsIn(journey, 'web')).toMatchObject([{ status: 'working' }])
  })

  it('is the item’s where it shows what it did', async () => {
    const now = await opened('ci', 'web')
    const link = run([SAVED_SIZE], now)
    worksOn(journey, 'ci', FIXES, [{ kind: 'url', ref: link }])
    const same = suggestsIn(journey, 'web', { title: FIXES, link })
    await expect(same).rejects.toMatchObject(isCovered)
  })

  it.each(again)('is not what waits from before where %s', async (_how, test, days) => {
    const now = await opened('ci', 'web')
    await suggestsIn(journey, 'ci', { title: FIXES, link: run([SAVED_SIZE], now) })
    const { id } = openIn('ci')[0]!
    isShown(id, now)
    const later = now + days * DAY
    vi.setSystemTime(later)
    // Nobody started this one for a proposal: it is on what the run shows now.
    const link = run([test], later)
    worksOn(journey, 'web', FIXES, [{ kind: 'url', ref: link }])
    await readOpenItems(journey.runtime, { ask: true })
    expect(await accepts('ci', id)).toMatchObject({ handled: false })
    expect(itemsIn(journey, 'ci')).toMatchObject([{ status: 'working' }])
  })

  it('is still an item’s own where nobody knows what it shows', async () => {
    const now = await opened('ci', 'web')
    const link = run([SAVED_SIZE], now)
    await suggestsIn(journey, 'ci', { title: FIXES, link })
    const { id } = openIn('ci')[0]!
    isShown(id, now)
    worksOn(journey, 'web', FIXES, [{ kind: 'url', ref: link }])
    vi.setSystemTime(now + 31 * 60_000)
    expect(await accepts('ci', id)).toMatchObject({ handled: true })
    expect(itemsIn(journey, 'ci')).toEqual([])
  })

  describe('and suggested again by the next look of the same bot, an hour later', () => {
    const SIGN_IN = 'Fix the sign-in test'
    /** One look, from its start to its end. */
    const suggests = (title: string, tests: string[]) =>
      looksThrough(journey, 'ci', { title, link: run(tests, Date.now()) })
    /** What it suggested first, and how far that had come before the run was run again. */
    async function before(how: string) {
      journey = openJourney([bot('ci')])
      await journey.at(on(1, 8, 30))
      await suggests(FIXES, [SAVED_SIZE])
      const [first] = upNextOf(journey, 'ci')
      if (how === 'shown') {
        isShown(first!.proposalId!, Date.now())
      } else if (how === 'asked on its item') {
        await journey.at(on(1, 9, 1))
        const [item] = itemsIn(journey, 'ci')
        expect(item).toMatchObject({ status: 'needs_you' })
        // Its bot put the run on it too.
        const by = { kind: 'bot' as const, botId: 'ci', chatId: 'home-ci' }
        journey.items.link(item!.uid, [{ kind: 'url', ref: first!.link! }], by)
      }
      const proposal = journey.goals.proposal(first!.proposalId!)!
      expect(proposal.state).toBe(how === 'queued' ? 'queued' : 'presented')
      vi.setSystemTime(on(1, 9, 30))
      return { first: first!, proposal }
    }

    it.each([
      ['queued', SIGN_IN],
      ['queued', FIXES],
      ['shown', SIGN_IN],
      ['shown', FIXES],
      ['asked on its item', SIGN_IN]
    ])('keeps what was %s beside another failure, called “%s”', async (how, title) => {
      const { first, proposal } = await before(how)
      await suggests(title, [SIGNS_IN])
      const [kept, second] = upNextOf(journey, 'ci')
      expect(kept).toEqual(first)
      expect(second).toMatchObject({ title, link: first.link })
      expect(second!.id).not.toBe(first.id)
      expect(journey.goals.proposal(first.proposalId!)).toEqual(proposal)
      expect(journey.goals.proposal(second!.proposalId!)).toMatchObject({
        state: 'queued',
        suggestionId: second!.id,
        scopeKey: expect.stringContaining(SIGNS_IN),
        seenAt: Date.now()
      })
      // Each is said yes to for what it is.
      for (const shown of [second!, first]) {
        expect(await startsIn(journey, 'ci', shown)).toMatchObject({ botId: 'ci' })
        expect(journey.goals.proposal(shown.proposalId!)).toMatchObject({ state: 'accepted' })
      }
      const started = [first, second!].map(
        ({ proposalId }) => journey.goals.proposal(proposalId!)!.itemUid
      )
      expect(new Set(started).size).toBe(2)
      expect(itemsIn(journey, 'ci').map(({ status }) => status)).toEqual(['working', 'working'])
    })

    it.each(['queued', 'shown'])('is what was %s where the same test failed', async (how) => {
      const { first } = await before(how)
      await suggests(SIGN_IN, [SAVED_SIZE])
      expect(upNextOf(journey, 'ci')).toMatchObject([
        { title: how === 'shown' ? FIXES : SIGN_IN, createdAt: first.createdAt }
      ])
      expect(openIn('ci')).toHaveLength(1)
    })

    it.each([
      ['expired', 'expired' as const],
      ['was passed on', 'declined' as const]
    ])('takes the place of the first as any look does once its proposal %s', async (_how, to) => {
      const { first } = await before('shown')
      journey.goals.resolveProposal(first.proposalId!, to)
      await suggests(SIGN_IN, [SIGNS_IN])
      expect(upNextOf(journey, 'ci')).toMatchObject([{ title: SIGN_IN }])
    })

    it('takes the place of the first where it asks for something else about the same failure', async () => {
      await before('queued')
      const link = run([SAVED_SIZE], Date.now())
      await looksThrough(journey, 'ci', { title: 'Tell them it is red', link, workKind: 'reply' })
      expect(upNextOf(journey, 'ci')).toMatchObject([{ title: 'Tell them it is red' }])
      expect(openIn('ci')).toHaveLength(2)
    })

    it('stays beside the first when it is said again, until that is too old', async () => {
      const { first } = await before('queued')
      await suggests(SIGN_IN, [SIGNS_IN])
      await suggests(SIGN_IN, [SIGNS_IN])
      expect(upNextOf(journey, 'ci')).toMatchObject([{ id: first.id }, { title: SIGN_IN }])
      vi.setSystemTime(first.createdAt + 3 * DAY + 1)
      expect(upNextOf(journey, 'ci')).toMatchObject([{ title: SIGN_IN }])
    })

    it('goes with the first once a later look brings up neither', async () => {
      await before('queued')
      await suggests(SIGN_IN, [SIGNS_IN])
      await looksThrough(journey, 'ci', { title: 'Tidy the notes' })
      expect(upNextOf(journey, 'ci')).toMatchObject([{ title: 'Tidy the notes' }])
    })

    it('is held back by a dismissal of the same failure alone', async () => {
      const { first } = await before('queued')
      await journey.call('bots.suggestions.dismiss', { botId: 'ci', suggestionId: first.id })
      await journey.settle()
      await suggests(FIXES, [SIGNS_IN])
      expect(upNextOf(journey, 'ci')).toMatchObject([{ title: FIXES }])
      vi.setSystemTime(Date.now() + HOUR)
      await expect(suggests(FIXES, [SAVED_SIZE])).rejects.toThrow(/dismissed this recently/)
      expect(openIn('ci')).toMatchObject([{ scopeKey: expect.stringContaining(SIGNS_IN) }])
    })

    it('leaves the proposal of the other failure, whatever suggestion it takes the place of', async () => {
      const { first, proposal } = await before('queued')
      const link = run([SIGNS_IN], Date.now())
      const { goalId } = proposal
      const says = { goalId, title: SIGN_IN, why: 'It is red.', ask: 'Fix it.' }
      const outcome = journey.goals.draftProposal(
        'ci',
        { ...says, actionKind: 'suggest', urgency: 'digest', evidence: [] },
        {
          suggestion: { id: 'su-next', link, replaces: first.id },
          targets: {
            [link]: {
              key: ciFailureTarget({
                repo: 'acme/api',
                branch: 'main',
                workflow: 'CI',
                signature: SIGNS_IN
              }),
              at: Date.now()
            }
          }
        }
      )
      expect(outcome).toMatchObject({ ok: true, created: true })
      expect(journey.goals.proposal(proposal.id)).toEqual(proposal)
      expect(openIn('ci')).toHaveLength(2)
    })
  })

  it('is started as what it showed once that could be read', async () => {
    const now = await opened('ci')
    const link = 'https://github.com/acme/api/actions/runs/9'
    await suggestsIn(journey, 'ci', { title: FIXES, link })
    const [first] = upNextOf(journey, 'ci')
    vi.setSystemTime(now + HOUR)
    await suggestsIn(journey, 'ci', { title: FIXES, link: run([SAVED_SIZE], now) })
    const [shown] = upNextOf(journey, 'ci')
    expect(shown!.id).toBe(first!.id)
    expect(openIn('ci')).toMatchObject([
      { id: shown!.proposalId, scopeKey: expect.stringContaining(SAVED_SIZE), seenAt: now }
    ])
    await startsIn(journey, 'ci', shown!)
    expect(itemsIn(journey, 'ci')).toMatchObject([{ status: 'working', title: FIXES }])
  })

  it.each([
    ['a proposal of another failure', 0, true],
    ['one of days later', 4, true],
    ['one of the same days', 2, false]
  ])('starts nothing in Up next by %s', async (what, days, refused) => {
    const now = await opened('ci')
    await suggestsIn(journey, 'ci', { title: FIXES, link: run([SAVED_SIZE], now) })
    const [shown] = upNextOf(journey, 'ci')
    const db = journey.goals['db']
    db.prepare('UPDATE goal_proposal_links SET at = at + ?').run(days * DAY)
    if (what === 'a proposal of another failure') {
      db.prepare('UPDATE goal_proposals SET scope_key = replace(scope_key, ?, ?)').run(
        SAVED_SIZE,
        SIGNS_IN
      )
    }
    const starting = startsIn(journey, 'ci', shown!)
    await (refused
      ? expect(starting).rejects.toMatchObject({
          data: { botFailure: { code: 'suggestionChanged' } }
        })
      : starting)
    expect(itemsIn(journey, 'ci')).toHaveLength(refused ? 0 : 1)
  })
})

it.each([
  ['a type error in one file', ['TS2322']],
  ['a lint rule in one file', ['typescript/no-unused-vars']]
])('is as many as there are runs when all they share is %s', async (_what, tests) => {
  await opened('ci', 'web')
  const links = [7, 8].map((run) => runFailed('acme/api', run, { tests }))
  await suggestsIn(journey, 'ci', { title: READS, link: links[0]! })
  await suggestsIn(journey, 'web', { title: READS, link: links[1]! })
  expect([...openIn('ci'), ...openIn('web')].map((proposal) => proposal.links)).toEqual(
    links.map((link) => [link])
  )
})
