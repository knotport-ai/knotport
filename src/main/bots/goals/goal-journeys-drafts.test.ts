// Drafts made before the owner is asked, on a real repository, and the same journey on every agent a
// bot can run.
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BOT_AGENTS, type BotAgent } from '../../../shared/bots/bot-record-schemas'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import type { GoalPatch } from '../../../shared/bots/bot-goals'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import { checkFailed, journeyEdges, proposesEach } from './goal-journey-host.test-fixture'

const API = 'acme/api'
const goal = {
  title: 'Keep the build green',
  intent: 'Fix what breaks it.',
  probes: [{ adapter: 'github_poll', target: { repo: API, what: 'checks' } }]
}
const drafts: GoalPatch = { autonomy: 'prep', allowedActions: ['draft_pr_open'] }

let journey: Journey
afterEach(() => journey.close())

async function open(agent: BotAgent, edits: GoalPatch): Promise<void> {
  journey = openJourney([makeTestBot({ agent })])
  journey.checkout.make()
  await journey.goal(goal, edits)
  const draft = proposesEach({ action: 'draft_pr' })
  journey.answerWith((run) => {
    if (!run.worktree) {
      return draft(run)
    }
    appendFileSync(join(journey.checkout.pathOf(run), 'retry.txt'), 'three times\n')
    return 'Added a retry.'
  })
  await journey.at(on(8, 9))
  checkFailed(API, 'build', 'a'.repeat(40))
  await journey.until(on(8, 12, 55))
}

const PARITY = ['claude', 'codex', 'antigravity', 'gemini'] as const satisfies readonly BotAgent[]

describe.each(PARITY)('a draft by %s', (agent) => {
  it('is made in its own worktree, opened as a draft, and let go when passed on', async () => {
    await open(agent, drafts)
    const { checkout } = journey
    const start = checkout.git(checkout.main, 'rev-parse', 'main')
    const prep = journey.runs().find(({ worktree }) => worktree)
    expect(prep?.agent).toBe(agent)
    const [branch = '', folder = ''] = [...checkout.worktrees][0] ?? []
    expect(checkout.pathOf(prep!)).toBe(folder)

    // Only the draft's own branch moved, here and on GitHub.
    expect(existsSync(join(checkout.main, 'retry.txt'))).toBe(false)
    expect(checkout.git(checkout.main, 'status', '--porcelain')).toBe('')
    expect(checkout.git(checkout.remote, 'rev-parse', 'main')).toBe(start)
    expect(checkout.branches(checkout.remote).toSorted()).toEqual([branch, 'main'].toSorted())
    expect(checkout.reviews).toMatchObject([
      { draft: true, base: 'main', head: branch, worktreeSelector: `id:${branch}` }
    ])
    expect(journey.badge()).toBe(0)

    await journey.until(on(8, 13))
    const [proposal] = await journey.presented()
    expect(proposal).toMatchObject({
      prepState: 'ready',
      prUrl: 'https://github.com/acme/api/pull/41',
      blastRadius: {
        where: { kind: 'repo', repo: API, branch },
        reach: 'draft_external',
        neverAutoMergesOrSends: true
      }
    })
    expect(journey.badge()).toBe(1)
    const [decision] = (await journey.phone()).decisions
    expect(decision?.proposal).toMatchObject({ prepared: true })
    expect(decision?.proposal?.blastRadius.where.label).toContain(branch)

    await journey.respond(proposal!.id, 'not_now')
    await journey.until(on(8, 13, 5))
    expect(journey.badge()).toBe(0)
    expect(checkout.worktrees.size).toBe(0)
    expect(existsSync(folder)).toBe(false)
    expect(journeyEdges.githubWrites).toEqual([
      ['api', '-X', 'PATCH', 'repos/acme/api/pulls/41', '-f', 'state=closed']
    ])
  })
})

describe('a draft', () => {
  it('stays on this computer when its goal may not open pull requests', async () => {
    await open('claude', { autonomy: 'prep' })
    await journey.until(on(8, 13))
    const { checkout } = journey
    expect(checkout.reviews).toEqual([])
    expect(checkout.branches(checkout.remote)).toEqual(['main'])
    const [branch] = [...checkout.worktrees.keys()]
    expect(await journey.presented()).toMatchObject([
      { prUrl: null, blastRadius: { where: { branch }, reach: 'local_worktree' } }
    ])
  })

  it('is kept when taken up, and nothing merges it or marks it ready', async () => {
    await open('claude', drafts)
    await journey.until(on(8, 13))
    const [proposal] = await journey.presented()
    await journey.respond(proposal!.id, 'accept')
    await journey.until(on(8, 15))
    expect(journey.checkout.worktrees.size).toBe(1)
    expect(journeyEdges.githubWrites).toEqual([])
    expect(journey.goals.proposal(proposal!.id)?.state).toBe('accepted')
    expect(journey.badge()).toBe(0)
  })
})

it.each(BOT_AGENTS)('works the same with a bot on %s', async (agent) => {
  journey = openJourney([makeTestBot({ agent })])
  const made = await journey.goal(goal)
  expect(made).toMatchObject({ status: 'active', now: { calibrating: true } })
  journey.answerWith(proposesEach())
  await journey.at(on(8, 9))
  checkFailed(API, 'build', 'a'.repeat(40))
  await journey.until(on(8, 13))
  expect(journey.runs().map((run) => run.agent)).toEqual([agent])
  const [proposal] = await journey.presented()
  expect(journey.needsYou()).toBe(1)
  expect(journey.unreadReplies()).toBe(0)
  expect(journey.notices).toHaveLength(1)
  await journey.respond(proposal!.id, 'accept')
  expect(journey.goals.proposal(proposal!.id)?.state).toBe('accepted')
  expect(journey.badge()).toBe(0)
})
