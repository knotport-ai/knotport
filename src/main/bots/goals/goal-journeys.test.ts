// Goals from the owner's first word to what they answer: what is asked for, found, judged, brought
// and counted, over the real engine, files, RPC methods and phone gateway.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { on, openJourney, type Journey } from './goal-journey.test-fixture'
import {
  checkFailed,
  journeyEdges,
  linearHas,
  promptFindings,
  proposesEach,
  pullOpened,
  slackSays
} from './goal-journey-host.test-fixture'
import { goalAutomationId } from './goal-connector-triggers'

const DAY = 24 * 60 * 60 * 1000
const API = 'acme/api'
const pulls = { adapter: 'github_poll', target: { repo: API, what: 'pulls' } }
const checks = { adapter: 'github_poll', target: { repo: API, what: 'checks' } }
const slack = { adapter: 'slack_cursor', target: { channel: 'C1' } }
const linear = { adapter: 'linear_cursor', target: { team: 'ENG' } }
const watching = (...probes: Record<string, unknown>[]) => ({
  title: 'Watch releases',
  intent: 'Say when something blocks a release.',
  probes
})

let journey: Journey
beforeEach(() => {
  journey = openJourney()
})
afterEach(() => journey.close())

const stamp = (at: number) => new Date(at).toISOString()

/** Everything a source held before the goal was asked for. */
function history(): void {
  const before = Date.now() - DAY
  pullOpened(API, 1, 'An old change', before)
  pullOpened(API, 2, 'Another old change', before + 1)
  checkFailed(API, 'build', 'a'.repeat(40), before)
  linearHas({
    identifier: 'ENG-1',
    title: 'An old issue',
    createdAt: stamp(before),
    updatedAt: stamp(before)
  })
  slackSays('C1', { ref: 'm-old', text: 'An old message', at: before, author: 'Sam' })
}

describe('asking for a goal in chat', () => {
  it('starts it at the owner’s yes, with none of the past and nothing to read', async () => {
    history()
    const { suggestion } = await journey.call<{ suggestion: { id: string } }>(
      'bots.goals.propose',
      { callerSessionId: 'home-bot-1', goal: watching(pulls, checks, linear, slack) },
      { kind: 'local-cli' }
    )
    expect(journey.goals.goals('bot-1')).toEqual([])
    expect(journey.cards()).toMatchObject([
      { sessionId: 'home-bot-1', body: { kind: 'status', goalConfirm: { botId: 'bot-1' } } }
    ])
    const { goal } = await journey.call<{ goal: Awaited<ReturnType<Journey['goal']>> }>(
      'bots.goals.confirm',
      { botId: 'bot-1', suggestionId: suggestion.id }
    )
    expect(goal).toMatchObject({
      status: 'active',
      observeUntil: on(7, 10),
      now: { effective: 'observe', calibrating: true },
      origin: { path: 'chat' }
    })
    await journey.until(on(0, 14))
    expect(journey.findings(goal, true)).toEqual([])
    expect(journey.runs()).toEqual([])
    expect(journey.badge()).toBe(0)
    expect(await journey.phone()).toMatchObject({ decisions: [], alerts: 0 })
  })
})

describe('a day when nothing happens', () => {
  it('starts no run, calls no model and leaves nothing unread', async () => {
    history()
    const goal = await journey.goal(watching(pulls, checks, linear, slack))
    const { all } = journeyEdges.reads
    const cards = journey.cards().length
    await journey.until(on(1, 10))
    expect(journeyEdges.reads.all - all).toBeGreaterThan(24 * 30)
    expect(journey.findings(goal, true)).toEqual([])
    expect(await journey.engine.runsToday('bot-1')).toMatchObject({ total: 0, urgent: 0 })
    expect(journey.goals.triageRunsSince('bot-1', 0)).toMatchObject({ total: 0, urgent: 0 })
    expect(journey.runs()).toEqual([])
    expect(journey.cards()).toHaveLength(cards)
    expect(journey.notices).toEqual([])
    expect(journey.badge()).toBe(0)
  })
})

describe('news from several places', () => {
  it('becomes one finding each, grouped by what it is about, and a digest of three', async () => {
    history()
    const pushed = {
      adapter: 'connector_event',
      target: { source: 'github', events: ['pr_opened'], in: [API] }
    }
    const goal = await journey.goal(watching(pulls, checks, linear, slack, pushed))
    // Past its first week, so its digest may alert.
    await journey.at(on(8, 9))
    // Five minutes on, every source is next read in the same minute.
    await journey.until(on(8, 9, 5))
    const before = journey.badge()
    pullOpened(API, 12, 'Release 2.0')
    checkFailed(API, 'build', 'b'.repeat(40))
    checkFailed(API, 'lint', 'b'.repeat(40))
    linearHas({
      identifier: 'ENG-7',
      title: 'Release notes are missing',
      createdAt: stamp(Date.now()),
      updatedAt: stamp(Date.now())
    })
    slackSays('C1', { ref: 'm-1', text: 'Is 2.0 out?', at: Date.now(), author: 'Sam' })
    const [trigger] = journey.engine.triggers(0)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a fact is built from these fields only.
    const delivery = {
      kind: 'trigger',
      automationId: goalAutomationId('bot-1'),
      triggerId: trigger!.id,
      botId: 'bot-1',
      event: { key: 'd1', place: API, subject: `${API}#12`, occurredAt: Date.now() }
    } as unknown as Parameters<Journey['engine']['deliver']>[0]
    expect(await journey.engine.deliver(delivery)).toBe(true)
    journey.answerWith((run) => {
      const found = promptFindings(run.text)
      const { proposals } = JSON.parse(proposesEach()(run))
      const failed = found.filter(({ text }) => text.includes('CI failed'))
      return JSON.stringify({
        groups: [{ findings: failed.map(({ finding }) => finding) }],
        proposals
      })
    })
    await journey.until(on(8, 12, 55))

    // The pull request was pushed and polled, and is still one finding.
    const findings = journey.findings(goal)
    expect(findings).toHaveLength(5)
    expect(findings.find(({ summary }) => summary.includes('#12'))).toMatchObject({
      reinforcements: 1
    })
    const failures = findings.filter(({ summary }) => summary.includes('CI failed'))
    expect(failures).toHaveLength(2)
    expect(failures[0]!.clusterId).toBe(failures[1]!.clusterId)
    expect(journey.runs()).toHaveLength(1)
    expect(promptFindings(journey.runs()[0]!.text)).toHaveLength(5)
    // Found, judged and queued: still nothing the owner has to look at.
    expect(journey.badge()).toBe(before)

    await journey.until(on(8, 13, 30))
    const presented = await journey.presented()
    expect(presented).toHaveLength(3)
    expect(journey.needsYou()).toBe(presented.length)
    expect(journey.unreadReplies()).toBe(0)
    expect(journey.badge() - before).toBe(presented.length)
    const phone = await journey.phone()
    expect(phone.decisions.map(({ proposal }) => proposal?.proposalId).toSorted()).toEqual(
      presented.map(({ id }) => id).toSorted()
    )
    expect(phone.alerts).toBe(1)
    expect(journey.notices).toHaveLength(1)
    expect(journey.cards().at(-1)?.body).toMatchObject({
      kind: 'status',
      goalDigest: { proposals: [{}, {}, {}] }
    })

    // Answering takes each off the count, and nothing is brought twice.
    for (const [index, { id }] of presented.entries()) {
      await journey.respond(id, 'not_now')
      expect(journey.badge() - before).toBe(presented.length - index - 1)
    }
    await journey.until(on(8, 18))
    expect(journey.runs()).toHaveLength(1)
    expect(journey.badge()).toBe(before)
  })
})

describe('a goal made late in the day', () => {
  it('brings its first proposals that afternoon, not after the weekend', async () => {
    // Friday, long after the last digest of the week passed with nothing to say.
    await journey.at(on(9, 13))
    await journey.until(on(9, 17))
    await journey.goal(watching(checks))
    journey.answerWith(proposesEach())
    await journey.until(on(9, 17, 10))
    checkFailed(API, 'build', 'e'.repeat(40))
    await journey.until(on(9, 17, 30))
    expect(await journey.presented()).toHaveLength(1)
    expect(journey.cards().filter(({ body }) => body.goalDigest)).toHaveLength(1)
  })
})

describe('a goal’s first week', () => {
  it('brings what it found without alerting or preparing, and says it is still learning', async () => {
    const asked = { autonomy: 'prep', allowedActions: ['draft_pr_open'] } as const
    const goal = await journey.goal(
      watching({ ...pulls }, { ...checks, urgentWhen: [{ event: 'ci_failed' }] }),
      { ...asked, allowedActions: [...asked.allowedActions] }
    )
    journey.checkout.make()
    journey.answerWith(proposesEach({ action: 'draft_pr', urgency: 'urgent' }))
    await journey.at(on(1, 9))
    checkFailed(API, 'build', 'c'.repeat(40))
    await journey.until(on(1, 14))

    const { goals } = await journey.call<{ goals: (typeof goal)[] }>('bots.goals.list', {
      botId: 'bot-1'
    })
    const view = goals.find(({ id }) => id === goal.id)
    expect(view).toMatchObject({
      autonomy: 'prep',
      now: { effective: 'observe', calibrating: true }
    })
    const [proposal] = await journey.presented()
    expect(proposal).toMatchObject({ urgency: 'digest', prepState: null })
    expect(journey.needsYou()).toBe(1)
    expect(journey.notices).toEqual([])
    const phone = await journey.phone()
    expect(phone.alerts).toBe(0)
    expect(phone.decisions).toMatchObject([{ status: 'open', proposal: { quiet: true } }])
    expect(journey.runs().filter(({ worktree }) => worktree)).toEqual([])
    expect(journey.checkout.worktrees.size).toBe(0)

    // The week over, what the owner chose applies by itself.
    await journey.at(on(8, 9))
    pullOpened(API, 30, 'Add a retry')
    checkFailed(API, 'build', 'd'.repeat(40))
    journey.answerWith(proposesEach({ action: 'draft_pr' }))
    await journey.until(on(8, 10))
    expect(journey.runs().some(({ worktree }) => worktree)).toBe(true)
  })
})
