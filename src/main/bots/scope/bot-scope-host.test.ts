// A bot's scope read off a host as it stands: its home files, goals, items and workspaces, and what the
// other bots have in hand.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runFailed } from '../goals/goal-journey-github.test-fixture'
import { on, openJourney, type Journey } from '../goals/goal-journey.test-fixture'
import { readOpenItems } from '../goals/goal-open-work'
import { bot, superagent } from '../goals/goal-rollup-journey.test-fixture'
import { readBotScope } from './bot-scope-host'

let journey: Journey
afterEach(() => {
  vi.restoreAllMocks()
  journey.close()
})

function open(): void {
  journey = openJourney([bot('ideas'), bot('api'), superagent()])
  Object.assign(journey.runtime, {
    listRepos: () =>
      ['acme/api', 'acme/longctx', 'acme/ui'].map((repo) => ({
        id: repo,
        path: `/work/${repo}`,
        displayName: repo.split('/')[1]!,
        gitRemoteIdentity: { canonicalKey: `github.com/${repo}`, remoteName: 'origin' }
      }))
  })
  says('ideas', 'SOUL.md', 'You turn research ideas into tests.')
  says('api', 'SOUL.md', 'You look after acme/api.')
}

const says = (botId: string, file: string, text: string): void =>
  writeFileSync(join(journey.root, 'bots', botId, file), text)
const scopeOf = (botId: string) =>
  readBotScope(
    journey.runtime,
    journey.runtime.bots.list().find(({ id }) => id === botId)!,
    on(0, 10)
  )

function hasOpen(botId: string, title: string, url: string): void {
  journey.items.add(
    {
      ownerBotId: botId,
      chatId: `home-${botId}`,
      source: { kind: 'home', title: null },
      title,
      status: 'working',
      links: [{ kind: 'url', ref: url }]
    },
    { kind: 'bot', botId, chatId: `home-${botId}` }
  )
}

describe('a bot’s scope on its host', () => {
  it('follows its MEMORY.md from one read to the next, with no repository of its own to begin with', async () => {
    open()
    says('ideas', 'MEMORY.md', '- The dip is worst at the middle.\n')
    expect((await scopeOf('ideas')).repos).toEqual([])

    says('ideas', 'MEMORY.md', '- The dip is worst at the middle.\n- The sweep: acme/longctx.\n')
    expect((await scopeOf('ideas')).repos).toEqual([
      { repo: 'acme/longctx', grounds: ['memory'], others: [] }
    ])
  })

  it('has the goals its owner confirmed, and not the default one, which says only when it looks', async () => {
    open()
    await journey.minute()
    expect(await journey.goals.defaultGoal('ideas')).not.toBeNull()
    expect((await scopeOf('ideas')).goals).toEqual([])

    await journey.goal(
      { title: 'Watch the sweep', intent: 'Say what each result means.', probes: [] },
      {},
      'ideas'
    )
    expect((await scopeOf('ideas')).goals).toEqual([
      { title: 'Watch the sweep', intent: 'Say what each result means.' }
    ])
  })

  it('tells what each other bot has in hand: a failing test by its name, not each of its runs', async () => {
    open()
    const failed = { tests: ['history > keeps the last message'] }
    hasOpen('api', 'Fix the import', 'https://github.com/acme/api/issues/15')
    hasOpen('api', 'Find why it fails', runFailed('acme/api', 71, failed))
    hasOpen('api', 'Skip it for now', runFailed('acme/api', 72, failed))
    // Asked of GitHub by whoever drafts or ends something; a scope goes by what is known already.
    await readOpenItems(journey.runtime, { ask: true })
    const { peers } = await scopeOf('chief')
    expect(peers.find(({ name }) => name === 'Api')).toMatchObject({
      purpose: 'You look after acme/api.',
      repos: ['acme/api'],
      inHand: ['acme/api#15', 'acme/api main ci src/a.test.ts history > keeps the last message']
    })
  })

  it('tells a bot that coordinates nobody what the others are for, and nothing they have in hand', async () => {
    open()
    hasOpen('api', 'Fix the import', 'https://github.com/acme/api/issues/15')
    const { peers } = await scopeOf('ideas')
    expect(peers.find(({ name }) => name === 'Api')).toEqual({
      name: 'Api',
      purpose: 'You look after acme/api.',
      repos: ['acme/api'],
      linked: [],
      inHand: [],
      coordinates: false
    })
    expect(peers.find(({ name }) => name === 'Chief')?.coordinates).toBe(true)
  })

  it('is worked out while the open items can’t be read', async () => {
    open()
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(journey.items, 'openLinks').mockImplementation(() => {
      throw new Error('SQLITE_BUSY')
    })
    expect((await scopeOf('chief')).peers.map(({ inHand }) => inHand)).toEqual([[], []])
    expect(warned).toHaveBeenCalled()
  })

  it('leaves out a paused bot, which looks after nothing now', async () => {
    open()
    const list = journey.runtime.bots.list()
    journey.runtime.bots.list = () =>
      list.map((entry) => (entry.id === 'api' ? { ...entry, paused: true } : entry))
    expect((await scopeOf('ideas')).peers.map(({ name }) => name)).toEqual(['Chief'])
  })

  it('has its own workspaces, and the open ones no bot has where it is about the repository', async () => {
    open()
    says('ideas', 'MEMORY.md', '- The sweep: acme/longctx.\n')
    const row = (worktreeId: string, repoId: string, over: Record<string, unknown> = {}) => ({
      worktreeId,
      repoId,
      displayName: worktreeId,
      agents: [{}],
      isArchived: false,
      lastActivityAt: on(0, 10),
      ...over
    })
    Object.assign(journey.runtime, {
      getWorktreePs: async () => ({
        worktrees: [
          row('own', 'acme/longctx', { bot: 'Ideas' }),
          row('theirs', 'acme/longctx', { bot: 'Api' }),
          row('nobody', 'acme/longctx'),
          row('elsewhere', 'acme/ui'),
          row('idle', 'acme/longctx', { lastActivityAt: on(-20, 10) }),
          row('closed', 'acme/longctx', { agents: [] })
        ]
      })
    })
    const scope = await scopeOf('ideas')
    expect(scope.workspaces.map(({ id }) => id)).toEqual(['own'])
    expect(scope.unclaimed.map(({ id }) => id)).toEqual(['nobody'])
  })

  it('is worked out from the rest when one source can’t be read', async () => {
    open()
    says('ideas', 'MEMORY.md', '- The sweep: acme/longctx.\n')
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    Object.assign(journey.runtime, {
      getWorktreePs: async () => {
        throw new Error('no worktrees now')
      }
    })
    const scope = await scopeOf('ideas')
    expect(scope.repos.map(({ repo }) => repo)).toEqual(['acme/longctx'])
    expect(scope.workspaces).toEqual([])
    expect(warned).toHaveBeenCalledWith(
      expect.stringContaining('without its workspaces'),
      expect.any(Error)
    )
  })
})
