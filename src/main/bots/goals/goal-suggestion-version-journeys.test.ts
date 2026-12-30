// Start in Up next begins what its owner was shown and nothing else: the same words, about the same thing,
// under the bot they were told of. Whatever changes a suggestion makes it another one.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { suggestionStartParams, type Suggestion } from '../../../shared/bots/bot-look-around'
import SyncDatabase from '../../sqlite/sync-database'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  bot,
  itemsIn,
  looksIn,
  startsIn,
  suggestsIn,
  SUPERAGENT,
  superagent,
  upNextOf,
  worksOn
} from './goal-rollup-journey.test-fixture'
import { openSuggestions } from './goal-look-around-migration'
import { suggestionStoodFor } from './goal-suggestion-mirror'
import { targetKey, targetOfLink } from './goal-target'
import { runtimeGoals } from './goals-runtime'

let journey: Journey
afterEach(() => {
  vi.restoreAllMocks()
  journey.close()
})

const ISSUE = 'https://github.com/acme/sync/issues/15'
const SAID = { title: 'Fix the lease', why: 'Two people hit it.', ask: 'Fix it.', link: ISSUE }
const CHANGED = { data: { botFailure: { code: 'suggestionChanged' } } }

async function opened(): Promise<void> {
  journey = openJourney([superagent(), bot('sync'), bot('docs')])
  await journey.minute()
}
/** What the bot suggests, as its Up next shows it. */
async function shows(botId: string, over: Record<string, string> = {}): Promise<Suggestion> {
  await suggestsIn(journey, botId, { ...SAID, ...over })
  return upNextOf(journey, botId)[0]!
}
const everyItem = () => ['sync', 'docs', SUPERAGENT].flatMap((id) => itemsIn(journey, id))
const openProposals = (botId: string) =>
  journey.goals.listProposals(botId, { states: ['candidate', 'queued', 'presented'] })
/** Starts nothing, and has every client read the list again. */
async function refuses(starting: () => Promise<unknown>, botId = SUPERAGENT): Promise<void> {
  const told = vi.spyOn(runtimeGoals(journey.runtime), 'changed')
  await expect(starting()).rejects.toMatchObject(CHANGED)
  expect(told).toHaveBeenCalledWith(botId)
  told.mockRestore()
  expect(everyItem()).toEqual([])
}

describe('a suggestion said again before its owner saw the proposal for it', () => {
  it.each([
    ['asks for more', { ask: 'Fix it, and drop the old table.' }],
    ['gives another reason', { why: 'Five people hit it.' }],
    ['is called something else', { title: 'Repair the lease' }],
    ['is for no bot by name any more', { assign: 'me' }]
  ])('is another one when it %s, and the first starts nothing any more', async (_how, over) => {
    await opened()
    const first = await shows(SUPERAGENT, { assign: 'Sync' })
    const now = await shows(SUPERAGENT, { assign: 'Sync', ...over })
    expect(now.id).not.toBe(first.id)
    expect(now.revision).not.toBe(first.revision)
    expect(upNextOf(journey, SUPERAGENT)).toEqual([now])
    // One proposal is left, saying what the one now listed says.
    expect(openProposals(SUPERAGENT)).toMatchObject([
      { id: now.proposalId, suggestionId: now.id, title: now.title, ask: now.ask }
    ])
    await refuses(() => startsIn(journey, SUPERAGENT, first))
    const executor = now.assigneeBotId ?? SUPERAGENT
    expect(await startsIn(journey, SUPERAGENT, now)).toMatchObject({ botId: executor })
    expect(everyItem()).toMatchObject([
      { ownerBotId: executor, status: 'working', title: now.title }
    ])
    expect(everyItem()[0]!.description).toContain(now.ask)
  })

  it.each([
    ['another issue', { link: `${ISSUE}0` }],
    ['another bot', { assign: 'Docs' }],
    ['another kind of work', { workKind: 'review' }]
  ])('leaves the first as it was when it is for %s', async (_what, over) => {
    await opened()
    const first = await shows(SUPERAGENT, { assign: 'Sync' })
    await shows(SUPERAGENT, { assign: 'Sync', ...over })
    const [kept, second] = upNextOf(journey, SUPERAGENT)
    expect(kept).toEqual(first)
    expect(
      openProposals(SUPERAGENT)
        .map(({ id }) => id)
        .toSorted()
    ).toEqual([first.proposalId!, second!.proposalId!].toSorted())
    expect(await startsIn(journey, SUPERAGENT, first)).toMatchObject({ botId: 'sync' })
    expect(everyItem()).toMatchObject([{ ownerBotId: 'sync', title: SAID.title }])
  })

  it('is the same one when it says the same', async () => {
    await opened()
    const first = await shows(SUPERAGENT, { assign: 'Sync' })
    expect(await shows(SUPERAGENT, { assign: 'Sync' })).toEqual(first)
    expect(openProposals(SUPERAGENT)).toMatchObject([{ id: first.proposalId }])
  })

  it('stands as its owner was asked, once a briefing has shown it', async () => {
    await opened()
    const first = await shows(SUPERAGENT, { assign: 'Sync' })
    await journey.at(on(1, 8, 1))
    expect(openProposals(SUPERAGENT)).toMatchObject([{ state: 'presented' }])
    const again = await shows(SUPERAGENT, { assign: 'Sync', ask: 'Drop the table.' })
    expect(again).toEqual(first)
    await startsIn(journey, SUPERAGENT, again)
    expect(everyItem()[0]!.description).toContain('Fix it.')
    expect(everyItem()[0]!.description).not.toContain('Drop the table.')
  })
})

describe('Start with what is not on the list', () => {
  it.each([
    ['another version of it', { revision: '0123456789abcdef' }],
    ['another bot to do it', { executorBotId: 'docs' }],
    ['the bot that suggested it', { executorBotId: SUPERAGENT }],
    ['another kind of work', { workKind: 'review' }],
    ['another proposal', { proposalId: 'p_other' }]
  ])('is refused when it names %s', async (_what, over) => {
    await opened()
    const shown = await shows(SUPERAGENT, { assign: 'Sync' })
    const params = suggestionStartParams(SUPERAGENT, shown)
    expect(params).toMatchObject({
      executorBotId: 'sync',
      workKind: null,
      revision: expect.stringMatching(/^[0-9a-f]{16}$/),
      proposalId: openProposals(SUPERAGENT)[0]!.id
    })
    await refuses(async () => journey.call('bots.suggestions.start', { ...params, ...over }))
    expect(upNextOf(journey, SUPERAGENT)).toEqual([shown])
    expect(await journey.call('bots.suggestions.start', params)).toMatchObject({ botId: 'sync' })
  })

  const OTHERS: [string, string | null][] = [
    ['ask', 'Drop the table.'],
    ['title', 'Drop the table'],
    ['why', 'Nobody uses it.'],
    ['assignee_bot_id', 'docs'],
    ['work_kind', 'review'],
    ['action_kind', 'draft_pr'],
    ['scope_key', targetOfLink(`${ISSUE}0`)],
    ['scope_key', null],
    ['suggestion_id', 'su-other']
  ]
  const says = (column: string, value: string | null): void => {
    const db = new SyncDatabase(journey.paths.goals)
    db.prepare(`UPDATE goal_proposals SET ${column} = ?`).run(value)
    db.close()
  }

  it.each(OTHERS.slice(0, -1))(
    'is refused when its proposal has another %s: %s',
    async (column, value) => {
      await opened()
      const shown = await shows(SUPERAGENT, { assign: 'Sync' })
      says(column, value)
      await refuses(() => startsIn(journey, SUPERAGENT, shown))
      expect(openProposals(SUPERAGENT)).toMatchObject([{ state: 'queued' }])
    }
  )

  it.each(OTHERS)(
    'is refused when its proposal gets another %s once it was read: %s',
    async (column, value) => {
      await opened()
      const shown = await shows(SUPERAGENT, { assign: 'Sync' })
      const { respond } = journey.runtime.goals
      Object.assign(journey.runtime.goals, {
        respond: async (...answer: Parameters<typeof respond>) => {
          says(column, value)
          return respond(...answer)
        }
      })
      await refuses(() => startsIn(journey, SUPERAGENT, shown))
      expect(openProposals(SUPERAGENT)).toMatchObject([{ state: 'queued' }])
      expect(journey.mail).toEqual([])
    }
  )

  const REPO = 'https://github.com/acme/sync'
  const OTHER_REPO = 'https://github.com/acme/docs'
  /** Listed about a whole repository, or no place, and its proposal then about another. */
  const MOVES: [string, string | undefined, string | null][] = [
    ['one repository to another', REPO, targetOfLink(OTHER_REPO)],
    ['one repository to no place', REPO, null],
    ['one repository to a list in it', REPO, targetOfLink(`${REPO}/issues`)],
    ['one repository to its place in a goal', REPO, targetKey('repo', 'acme/sync')],
    ['no place to a repository', undefined, targetOfLink(REPO)]
  ]
  async function showsAt(link: string | undefined): Promise<Suggestion> {
    await opened()
    const { link: _issue, ...said } = SAID
    await suggestsIn(journey, SUPERAGENT, { ...said, assign: 'Sync', ...(link ? { link } : {}) })
    const shown = upNextOf(journey, SUPERAGENT)[0]!
    expect(openProposals(SUPERAGENT)).toMatchObject([
      { id: shown.proposalId, scopeKey: link ? targetOfLink(link) : null }
    ])
    return shown
  }

  it.each(MOVES)('is refused once its proposal went from %s', async (_what, link, scopeKey) => {
    const shown = await showsAt(link)
    says('scope_key', scopeKey)
    await refuses(() => startsIn(journey, SUPERAGENT, shown))
    expect(openProposals(SUPERAGENT)).toMatchObject([{ state: 'queued', scopeKey }])
  })

  it.each(MOVES)(
    'is refused when its proposal goes from %s once it was read',
    async (_what, link, scopeKey) => {
      const shown = await showsAt(link)
      const { respond } = journey.runtime.goals
      Object.assign(journey.runtime.goals, {
        respond: async (...answer: Parameters<typeof respond>) => {
          says('scope_key', scopeKey)
          return respond(...answer)
        }
      })
      await refuses(() => startsIn(journey, SUPERAGENT, shown))
      expect(openProposals(SUPERAGENT)).toMatchObject([{ state: 'queued', scopeKey }])
      expect(journey.mail).toEqual([])
    }
  )

  it.each([REPO, undefined])('starts what is still about %s', async (link) => {
    const shown = await showsAt(link)
    expect(await startsIn(journey, SUPERAGENT, shown)).toMatchObject({ botId: 'sync' })
    expect(everyItem()).toMatchObject([{ ownerBotId: 'sync', title: SAID.title }])
  })

  it('is no start when its proposal only ended meanwhile, and nobody said yes to it', async () => {
    await opened()
    const shown = await shows(SUPERAGENT, { assign: 'Sync' })
    const { respond } = journey.runtime.goals
    Object.assign(journey.runtime.goals, {
      respond: async (...answer: Parameters<typeof respond>) => {
        says('state', 'withdrawn')
        return respond(...answer)
      }
    })
    await refuses(() => startsIn(journey, SUPERAGENT, shown))
    expect(journey.mail).toEqual([])
  })

  it('is refused when another proposal has its name than the one it is listed with', async () => {
    await opened()
    const { id, proposalId } = await shows(SUPERAGENT, { assign: 'Sync' })
    // Nothing of the client's says which one it was shown with.
    const start = () =>
      journey.call('bots.suggestions.start', {
        botId: SUPERAGENT,
        suggestionId: id,
        executorBotId: 'sync'
      })
    const listedWith = (proposal: string) =>
      suggestionStoodFor(journey.runtime, SUPERAGENT, id, proposal)
    listedWith('p_other')
    await refuses(start)
    listedWith(proposalId!)
    expect(await start()).toMatchObject({ botId: 'sync' })
  })

  it('starts a bot’s own from a client that names only which one, and hands nothing over', async () => {
    await opened()
    const own = await shows('sync')
    expect(
      await journey.call('bots.suggestions.start', { botId: 'sync', suggestionId: own.id })
    ).toMatchObject({ botId: 'sync', started: { itemUid: expect.any(String) } })
    const { uid } = everyItem()[0]!
    journey.items.ownerStatus({ uids: [uid], to: 'done' }, { kind: 'owner' })
    // Nothing on such a client says that another bot would do it.
    const { id } = await shows(SUPERAGENT, {
      title: 'Fix the queue',
      link: `${ISSUE}1`,
      assign: 'Sync'
    })
    await expect(
      journey.call('bots.suggestions.start', { botId: SUPERAGENT, suggestionId: id })
    ).rejects.toMatchObject(CHANGED)
    expect(everyItem()).toHaveLength(1)
  })
})

describe('Start on what something open does already', () => {
  it('leads to the bot and the item that have it, not to the bot it was for', async () => {
    await opened()
    const shown = await shows(SUPERAGENT, { assign: 'Sync' })
    const other = worksOn(journey, 'docs', 'Fix the lost lease', [{ kind: 'url', ref: ISSUE }])
    expect(await startsIn(journey, SUPERAGENT, shown)).toEqual({
      ask: '',
      botId: 'docs',
      started: { itemUid: other.uid, covered: true }
    })
    expect(everyItem().map(({ uid }) => uid)).toEqual([other.uid])
    expect(upNextOf(journey, SUPERAGENT)).toEqual([])
  })
})

describe('after a restart', () => {
  type Row = Record<string, string | null>
  /** The suggestion as it is listed, and its proposal as another Knotport left it. */
  async function restarted(row: Row): Promise<{ shown: Suggestion; proposalId: string }> {
    await opened()
    const shown = await shows(SUPERAGENT, { assign: 'Sync' })
    const db = new SyncDatabase(journey.paths.goals)
    for (const [column, value] of Object.entries(row)) {
      db.prepare(`UPDATE goal_proposals SET ${column} = ?`).run(value)
    }
    db.close()
    return { shown, proposalId: shown.proposalId! }
  }
  const adopts = () =>
    journey.goals.adoptSuggestions(
      SUPERAGENT,
      openSuggestions(journey.runtime.lookAround.get(SUPERAGENT))
    )

  it.each([
    ['kept its name', {}],
    ['named none', { suggestion_id: null }],
    ['named one that is gone', { suggestion_id: 'su-gone' }]
  ])('finds its proposal again where that %s', async (how, row) => {
    const { shown, proposalId } = await restarted(row)
    expect(adopts()).toEqual(
      how === 'named one that is gone' ? [] : [{ suggestionId: shown.id, proposalId }]
    )
  })

  it.each([
    ['for another bot', { assignee_bot_id: 'docs' }],
    ['for no bot by name', { assignee_bot_id: null }],
    ['of another kind', { work_kind: 'review' }],
    ['about another issue', { scope_key: targetOfLink(`${ISSUE}0`) }],
    ['that asks for something else', { ask: 'Drop the table.' }]
  ])('takes no proposal %s, with its name on it or without', async (_what, row) => {
    const { shown, proposalId } = await restarted(row)
    expect(adopts()).toEqual([])
    // Nor does that one go on standing for it.
    expect(journey.goals.proposalOfSuggestion(SUPERAGENT, shown.id)).toBeNull()
    expect(journey.goals.proposal(proposalId)).toMatchObject({ suggestionId: null })
    expect(adopts()).toEqual([])
  })
})

it('lists two tickets apart that one address tells apart only by its query', async () => {
  await opened()
  const says = looksIn(journey, 'docs')
  const ticket = (id: number) => ({
    title: 'Answer the ticket',
    link: `https://tickets.example.com/view?id=${id}`
  })
  await says(ticket(1))
  await says(ticket(2))
  expect(upNextOf(journey, 'docs').map(({ link }) => link)).toEqual([
    ticket(1).link,
    ticket(2).link
  ])
  expect(openProposals('docs')).toHaveLength(2)
})
