import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  GOAL_LIMITS,
  GOAL_TIMES,
  effectiveGoalAutonomy,
  type Goal
} from '../../../shared/bots/bot-goals'
import { GOAL_FINDING_REFUSALS } from './goal-findings'
import type { GoalStore } from './goal-store'
import {
  DAY,
  findingInput,
  foundIn,
  goalInput,
  madeGoal,
  openGoalStore,
  proposalInput,
  WEDNESDAY
} from './goal-store.test-fixture'
import { GOAL_REFUSALS, GOAL_PROPOSAL_REFUSALS, GOAL_SUGGESTION_REFUSALS } from './goal-store-types'
import { targetOfLink } from './goal-target'

let store: GoalStore
beforeEach(() => {
  store = openGoalStore()
})
afterEach(() => store.dispose())

const secret = `token ghp_${'a1B2'.repeat(9)}`

describe('goals', () => {
  it('only observes for the first week, keeping what the owner chose', () => {
    const { draft } = goalInput()
    const goal = madeGoal(store, { calibrates: true, draft: { ...draft, autonomy: 'auto_safe' } })
    expect(goal.observeUntil).toBe(WEDNESDAY + GOAL_TIMES.calibration)
    expect(effectiveGoalAutonomy(goal, WEDNESDAY + 6 * DAY)).toEqual({
      effective: 'observe',
      calibrating: true,
      chosenFrom: goal.observeUntil
    })
    expect(effectiveGoalAutonomy(goal, WEDNESDAY + 7 * DAY)).toEqual({
      effective: 'auto_safe',
      calibrating: false,
      chosenFrom: null
    })
  })

  it('refuses a goal for a group, one with a secret and one with no starting point', () => {
    const { draft } = goalInput()
    const refusals = [
      goalInput({ draft: { ...draft, groupConversationId: 'group-1' } }),
      goalInput({ draft: { ...draft, intent: `Use ${secret}` } }),
      goalInput({ probes: [{ adapter: 'items', target: {}, urgentWhen: [], watermark: '' }] })
    ].map((input) => store.createGoal(input, WEDNESDAY))
    expect(refusals).toEqual([
      { ok: false, refusal: GOAL_REFUSALS.group },
      { ok: false, refusal: GOAL_REFUSALS.secret },
      { ok: false, refusal: GOAL_REFUSALS.watermark }
    ])
    expect(store.goals('bot-1')).toEqual([])
  })

  it('makes one default goal per bot, which can be paused but not archived', () => {
    const first = madeGoal(store, { kind: 'default' })
    expect(madeGoal(store, { kind: 'default', title: 'Another' }).id).toBe(first.id)
    expect(store.updateGoal('bot-1', first.id, { status: 'archived' })).toEqual({
      ok: false,
      refusal: GOAL_REFUSALS.defaultGoal
    })
    expect(store.updateGoal('bot-1', first.id, { status: 'paused' })).toMatchObject({ ok: true })
    expect(store.updateGoal('bot-2', first.id, { status: 'active' })).toMatchObject({ ok: false })
  })
})

describe('findings', () => {
  it('reinforces the same fact instead of adding it again', () => {
    const goal = madeGoal(store)
    const id = foundIn(store, goal)
    expect(foundIn(store, goal, {}, WEDNESDAY + DAY)).toBe(id)
    const [finding, ...others] = store.listFindings('bot-1')
    expect(others).toEqual([])
    expect(finding).toMatchObject({ reinforcements: 1, lastReinforcedAt: WEDNESDAY + DAY })
  })

  it('groups findings by a shared reference and never by their words', () => {
    const goal = madeGoal(store)
    foundIn(store, goal, { key: 'a', anchor: 'github:acme/api#1' })
    foundIn(store, goal, { key: 'b', anchor: 'github:acme/api#1', summary: 'Something else' })
    foundIn(store, goal, { key: 'c' })
    foundIn(store, goal, { key: 'd' })
    const byKey = store.listFindings('bot-1').map(({ clusterId }) => clusterId)
    expect(new Set(byKey.filter(Boolean)).size).toBe(1)
    expect(byKey.filter(Boolean)).toHaveLength(2)
  })

  it('redacts a secret a source wrote and refuses one the bot wrote', () => {
    const goal = madeGoal(store)
    const leaked = findingInput(goal.id, { summary: `Leaked ${secret}` })
    expect(store.recordBotFinding('bot-1', leaked)).toEqual({
      ok: false,
      refusal: GOAL_FINDING_REFUSALS.secret
    })
    expect(store.recordFindings('bot-1', [leaked])).toBe(1)
    expect(store.listFindings('bot-1')[0]?.summary).not.toContain('ghp_')
  })

  it.each([
    'javascript:alert(1)',
    'file:///etc/hosts',
    'data:text/html,hello',
    `https://ada:${'a1B2'.repeat(9)}@github.com/acme/api/pull/1`,
    'not a link'
  ])('refuses one that links %s', (url) => {
    const goal = madeGoal(store)
    expect(store.recordBotFinding('bot-1', findingInput(goal.id, { url }))).toEqual({
      ok: false,
      refusal: GOAL_FINDING_REFUSALS.secret
    })
    expect(store.listFindings('bot-1')).toEqual([])
  })

  it('refuses a goal of another bot', () => {
    const goal = madeGoal(store, { botId: 'bot-2' })
    expect(store.recordBotFinding('bot-1', findingInput(goal.id))).toEqual({
      ok: false,
      refusal: GOAL_FINDING_REFUSALS.goal
    })
  })

  it('archives weak ones after a week and others after two, keeping evidence of open proposals', () => {
    const goal = madeGoal(store)
    const weak = foundIn(store, goal, { key: 'weak', weight: 0.5 })
    const strong = foundIn(store, goal, { key: 'strong', weight: 2 })
    const cited = foundIn(store, goal, { key: 'cited', weight: 0.5 })
    expect(store.draftProposal('bot-1', proposalInput(goal.id, [cited]), {}, WEDNESDAY).ok).toBe(
      true
    )
    const live = (): string[] => store.listFindings('bot-1').map(({ id }) => id)
    store.decay(WEDNESDAY + 7 * DAY)
    expect(live().toSorted()).toEqual([weak, strong, cited].toSorted())
    store.decay(WEDNESDAY + 7 * DAY + 1)
    expect(live().toSorted()).toEqual([strong, cited].toSorted())
    store.decay(WEDNESDAY + 14 * DAY + 1)
    expect(live()).toEqual([cited])
    const archivedAt = WEDNESDAY + 7 * DAY + 1
    expect(store.decay(archivedAt + 90 * DAY + 1).purged).toBe(1)
    expect(store.listFindings('bot-1', { ids: [weak], raw: true })).toEqual([])
  })

  it(`keeps at most ${GOAL_LIMITS.liveFindings} live ones, dropping the weakest`, () => {
    const goal = madeGoal(store)
    const inputs = Array.from({ length: GOAL_LIMITS.liveFindings + 5 }, (_, index) =>
      findingInput(goal.id, { key: `k${index}`, weight: index < 5 ? 0.1 : 1 })
    )
    store.recordFindings('bot-1', inputs, WEDNESDAY)
    const archived = store
      .listFindings('bot-1', { raw: true, limit: 500 })
      .filter(({ state }) => state === 'archived')
    expect(archived.every(({ weight }) => weight === 0.1)).toBe(true)
    const extra = store.recordBotFinding(
      'bot-1',
      findingInput(goal.id, { key: 'one more' }),
      WEDNESDAY + 1
    )
    expect(extra.ok).toBe(true)
    expect(store.pendingFindings('bot-1')).toHaveLength(GOAL_LIMITS.triageFindings)
  })
})

describe('audiences', () => {
  it('never lets a personal goal and a group finding meet', () => {
    const goal = madeGoal(store)
    const own = foundIn(store, goal)
    const groups = findingInput(goal.id, { audience: 'group:g1', key: 'from the group' })
    expect(store.recordBotFinding('bot-1', groups)).toEqual({
      ok: false,
      refusal: GOAL_FINDING_REFUSALS.audience
    })
    const other = store.recordBotFinding('bot-1', { ...groups, goalIds: [] })
    if (!other.ok) {
      throw new Error(other.refusal)
    }
    expect(store.clusterFindings('bot-1', [own, other.findingId], {})).toEqual({
      ok: false,
      refusal: GOAL_FINDING_REFUSALS.audience
    })
    expect(store.draftProposal('bot-1', proposalInput(goal.id, [other.findingId]))).toEqual({
      ok: false,
      refusal: GOAL_PROPOSAL_REFUSALS.unknownEvidence
    })
    expect(store.pendingFindings('bot-1').map(({ id }) => id)).toEqual([own])
  })

  it('keeps the same fact from two audiences as two findings', () => {
    const goal = madeGoal(store)
    foundIn(store, goal)
    store.recordBotFinding('bot-1', findingInput(goal.id, { audience: 'group:g1', goalIds: [] }))
    expect(
      store
        .listFindings('bot-1')
        .map(({ audience }) => audience)
        .toSorted()
    ).toEqual(['group:g1', 'personal'])
  })
})

describe('proposals', () => {
  it('needs evidence and proposes one story once', () => {
    const goal = madeGoal(store)
    expect(store.draftProposal('bot-1', proposalInput(goal.id, []))).toEqual({
      ok: false,
      refusal: GOAL_PROPOSAL_REFUSALS.evidence
    })
    const evidence = [foundIn(store, goal, { anchor: 'github:acme/api#1' })]
    const first = store.draftProposal('bot-1', proposalInput(goal.id, evidence))
    const again = store.draftProposal(
      'bot-1',
      proposalInput(goal.id, evidence, { title: 'Said another way' })
    )
    expect(first).toMatchObject({ ok: true, created: true })
    expect(again).toMatchObject({ ok: true, created: false })
    expect(store.listProposals('bot-1')).toHaveLength(1)
  })

  const pull = (number: number) => `https://github.com/acme/api/pull/${number}`
  const about = (goal: Goal, number: number) =>
    foundIn(store, goal, { key: `pull ${number}`, url: pull(number) })

  it('never puts one thing under the proposal of another that has its title', () => {
    const goal = madeGoal(store)
    const draft = (number: number) =>
      store.draftProposal(
        'bot-1',
        proposalInput(goal.id, [about(goal, number)], { title: 'Review the pull request' })
      )
    const [first, second] = [draft(41), draft(42)]
    expect(first).toMatchObject({ created: true, proposal: { scopeKey: targetOfLink(pull(41)) } })
    expect(second).toMatchObject({ created: true, proposal: { scopeKey: targetOfLink(pull(42)) } })
    const { id } = first?.ok ? first.proposal : { id: '' }
    // Nor is anything of the second written to the first.
    expect(store.proposalEvidence(id)).toMatchObject([{ url: pull(41) }])
    expect(draft(41)).toMatchObject({ created: false, proposal: { id } })
    expect(store.listProposals('bot-1')).toHaveLength(2)
  })

  it('keeps a review and a fix of one thing, and the parts of it handed to two bots, apart', () => {
    const goal = madeGoal(store)
    const evidence = [about(goal, 41)]
    const draft = (
      title: string,
      from: Parameters<GoalStore['draftProposal']>[2] = {},
      over: Parameters<typeof proposalInput>[2] = {}
    ) => store.draftProposal('bot-1', proposalInput(goal.id, evidence, { title, ...over }), from)
    expect(draft('Review it')).toMatchObject({ created: true })
    expect(draft('Fix it')).toMatchObject({ created: true, proposal: { workKind: 'change' } })
    expect(draft('Have a look', {}, { workKind: 'review' })).toMatchObject({ created: false })
    // Its own offer to do it is that very review, whoever it would hand it to.
    expect(draft('Review it', { assigneeBotId: 'docs' })).toMatchObject({ ok: false })
    expect(store.listProposals('bot-1')).toHaveLength(2)
    for (const assigneeBotId of ['docs', 'api']) {
      expect(draft('Reply to it', { assigneeBotId })).toMatchObject({
        created: true,
        proposal: { assigneeBotId }
      })
    }
    expect(store.listProposals('bot-1')).toHaveLength(4)
  })

  it('keeps only web pages beside a proposal, whoever writes them there', () => {
    const goal = madeGoal(store)
    const input = proposalInput(goal.id, [about(goal, 41)])
    const drafted = store.draftProposal('bot-1', input)
    const { id } = drafted.ok ? drafted.proposal : { id: '' }
    const unsafe = [
      'javascript:alert(1)',
      'file:///etc/hosts',
      `${pull(41)}?token=${'a1B2'.repeat(9)}`
    ]
    store.keepProposalLinks(
      id,
      [...unsafe, `${pull(41)}/files?plain=1`].map((url) => ({ url, at: null, botId: 'bot-1' }))
    )
    expect(store.proposal(id)?.links).toEqual([pull(41)])
  })

  it('hands no other bot what is to run unasked', () => {
    const { draft } = goalInput()
    const goal = madeGoal(store, {
      draft: { ...draft, autonomy: 'auto_safe', allowedActions: ['rerun_ci'] }
    })
    const input = proposalInput(goal.id, [foundIn(store, goal)], { autoAction: 'rerun_ci' })
    expect(store.draftProposal('bot-1', input, { assigneeBotId: 'docs' })).toEqual({
      ok: false,
      refusal: GOAL_PROPOSAL_REFUSALS.autoAssigned
    })
    expect(store.draftProposal('bot-1', input, { assigneeBotId: 'bot-1' })).toMatchObject({
      ok: true,
      proposal: { assigneeBotId: null }
    })
  })

  const presented = (over: Parameters<typeof proposalInput>[2] = {}) => {
    const goal = madeGoal(store)
    const evidence = [foundIn(store, goal, { anchor: 'github:acme/api#1' })]
    const outcome = store.draftProposal(
      'bot-1',
      proposalInput(goal.id, evidence, over),
      {},
      WEDNESDAY
    )
    if (!outcome.ok) {
      throw new Error(outcome.refusal)
    }
    store.reserveProposal(outcome.proposal.id, 'd_1')
    store.proposalPresented(outcome.proposal.id, WEDNESDAY)
    return { goal, evidence, id: outcome.proposal.id }
  }
  const owner = { kind: 'owner', device: 'desktop' } as const

  it('takes one answer, and says so to the second device', () => {
    const { id } = presented()
    expect(store.respond('bot-1', id, 'accept', owner, false)).toMatchObject({
      ok: true,
      proposal: { state: 'accepted' }
    })
    expect(store.respond('bot-1', id, 'not_now', owner, false)).toMatchObject({
      ok: true,
      handled: true
    })
    expect(store.owedFeedback('bot-1')).toHaveLength(1)
  })

  it('stays away from what the owner passed on for two weeks', () => {
    const { goal, evidence, id } = presented()
    store.respond('bot-1', id, 'not_now', owner, false, WEDNESDAY)
    const again = (now: number) =>
      store.draftProposal('bot-1', proposalInput(goal.id, evidence), {}, now)
    expect(again(WEDNESDAY + 13 * DAY)).toEqual({
      ok: false,
      refusal: GOAL_PROPOSAL_REFUSALS.declined
    })
    expect(again(WEDNESDAY + 15 * DAY)).toMatchObject({ ok: true, created: true })
  })

  it('raises autonomy only when the owner confirmed it', () => {
    const { goal, id } = presented()
    store.respond('bot-1', id, 'auto_draft_next', owner, false)
    expect(store.goal(goal.id)?.autonomy).toBe('observe')
    store.dispose()
    store = openGoalStore()
    const second = presented()
    store.respond('bot-1', second.id, 'auto_draft_next', owner, true)
    expect(store.goal(second.goal.id)?.autonomy).toBe('prep')
  })

  it('expires queued ones after three days and presented ones after seven', () => {
    const { id } = presented()
    expect(store.expireProposals(WEDNESDAY + 7 * DAY)).toEqual([])
    expect(store.expireProposals(WEDNESDAY + 7 * DAY + 1).map((entry) => entry.id)).toEqual([id])
    expect(store.proposal(id)?.state).toBe('expired')
  })

  it('turns an urgent one nobody reviewed in four hours into a digest one', () => {
    const goal = madeGoal(store)
    const drafted = store.draftProposal(
      'bot-1',
      proposalInput(goal.id, [foundIn(store, goal)], { urgency: 'urgent' }),
      {},
      WEDNESDAY
    )
    expect(drafted).toMatchObject({ ok: true, proposal: { state: 'candidate' } })
    store.expireProposals(WEDNESDAY + GOAL_TIMES.urgentFreshness)
    expect(store.listProposals('bot-1')[0]).toMatchObject({ state: 'queued', urgency: 'digest' })
  })

  it('refuses work outside the scope its owner confirmed', () => {
    const goal = madeGoal(store)
    const evidence = [foundIn(store, goal)]
    expect(
      store.draftProposal(
        'bot-1',
        proposalInput(goal.id, evidence, { actionKind: 'draft_pr', target: 'other/repo' })
      )
    ).toMatchObject({ ok: false })
    expect(
      store.draftProposal('bot-1', proposalInput(goal.id, evidence, { autoAction: 'rerun_ci' }))
    ).toEqual({ ok: false, refusal: GOAL_PROPOSAL_REFUSALS.autoAction })
  })

  it('stops a run at its limit', () => {
    const goal = madeGoal(store)
    store.beginTriage({
      sessionId: 'run-1',
      botId: 'bot-1',
      trigger: 'delta',
      startedAt: WEDNESDAY,
      findingsIn: 6
    })
    const outcomes = Array.from({ length: GOAL_LIMITS.proposalsPerRun + 1 }, (_, index) =>
      store.draftProposal(
        'bot-1',
        proposalInput(goal.id, [foundIn(store, goal, { key: `k${index}` })], {
          title: `Number ${index}`
        }),
        { sessionId: 'run-1' }
      )
    )
    expect(outcomes.filter(({ ok }) => ok)).toHaveLength(GOAL_LIMITS.proposalsPerRun)
    expect(outcomes.at(-1)).toEqual({ ok: false, refusal: GOAL_PROPOSAL_REFUSALS.full })
  })

  it('tries a draft twice, then leaves a plain suggestion', () => {
    const goal = madeGoal(store)
    const drafted = store.draftProposal(
      'bot-1',
      proposalInput(goal.id, [foundIn(store, goal)], { actionKind: 'draft_pr' })
    )
    if (!drafted.ok) {
      throw new Error(drafted.refusal)
    }
    const { id } = drafted.proposal
    expect(store.startPrep(id, 'run-1')).toBe(true)
    expect(store.startPrep(id, 'run-2')).toBe(false)
    expect(store.failPrep(id, 'no room')).toBe('retry')
    expect(store.startPrep(id, 'run-3')).toBe(true)
    expect(store.failPrep(id, 'no room')).toBe('suggest')
    expect(store.proposal(id)).toMatchObject({
      actionKind: 'suggest',
      prepState: 'failed',
      prepFailure: 'no room'
    })
    expect(store.startPrep(id, 'run-4')).toBe(false)
  })
})

describe('suggestions', () => {
  const suggest = (origin: 'shelf' | 'pattern' | 'chat', now = WEDNESDAY, title = 'Watch CI') =>
    store.suggestGoal(
      'bot-1',
      {
        title,
        intent: 'Say when CI breaks.',
        preview: 'CI broke twice.',
        draft: { kind: 'create', goal: goalInput({ title }).draft },
        origin
      },
      now
    )

  it('never offers one the owner dismissed, unless they ask for it', () => {
    const first = suggest('shelf')
    if (!first.ok) {
      throw new Error(first.refusal)
    }
    store.dismissSuggestion('bot-1', first.suggestion.id, { kind: 'owner', device: 'desktop' })
    expect(suggest('shelf', WEDNESDAY + 400 * DAY)).toEqual({
      ok: false,
      refusal: GOAL_SUGGESTION_REFUSALS.dismissed
    })
    expect(suggest('chat')).toMatchObject({ ok: true, created: true })
  })

  it('offers one repeated pattern a week', () => {
    expect(suggest('pattern').ok).toBe(true)
    expect(suggest('pattern', WEDNESDAY + DAY, 'Watch docs')).toEqual({
      ok: false,
      refusal: GOAL_SUGGESTION_REFUSALS.tooSoon
    })
    expect(suggest('pattern', WEDNESDAY + 8 * DAY, 'Watch docs').ok).toBe(true)
  })

  it('makes one goal however many devices confirm it', () => {
    const offered = suggest('chat')
    if (!offered.ok) {
      throw new Error(offered.refusal)
    }
    const confirm = () =>
      store.confirmSuggestion('bot-1', offered.suggestion.id, { create: goalInput() })
    expect(confirm().ok).toBe(true)
    expect(confirm()).toEqual({ ok: false, refusal: GOAL_SUGGESTION_REFUSALS.gone })
    expect(store.goals('bot-1')).toHaveLength(1)
  })

  it('stays open when the goal it asks for is refused', () => {
    const offered = suggest('chat')
    if (!offered.ok) {
      throw new Error(offered.refusal)
    }
    const { draft } = goalInput()
    const create = goalInput({ draft: { ...draft, groupConversationId: 'g1' } })
    expect(store.confirmSuggestion('bot-1', offered.suggestion.id, { create }).ok).toBe(false)
    expect(store.listSuggestions('bot-1')).toHaveLength(1)
  })
})

it('reads findings of one moment in an order that never changes', () => {
  const goal = madeGoal(store)
  const ids = ['a', 'b', 'c', 'd'].map((key) => foundIn(store, goal, { key }))
  const later = foundIn(store, goal, { key: 'e', occurredAt: WEDNESDAY + 1 })
  const read = () => store.listFindings('bot-1', { goalId: goal.id, raw: true }).map(({ id }) => id)
  expect(read()).toEqual([later, ...ids.toSorted()])
  expect(read()).toEqual(read())
})

describe('digests and runs', () => {
  it('claims a slot once', () => {
    const first = store.claimDigest('bot-1', '2026-06-10:morning')
    expect(first).toMatchObject({ created: true, delivered: false })
    store.digestDelivered(first.id)
    expect(store.claimDigest('bot-1', '2026-06-10:morning')).toEqual({
      id: first.id,
      created: false,
      delivered: true
    })
  })

  it('counts urgent runs apart from the rest', () => {
    for (const [index, trigger] of (['delta', 'urgent', 'suggestions'] as const).entries()) {
      store.beginTriage({
        sessionId: `run-${index}`,
        botId: 'bot-1',
        trigger,
        startedAt: WEDNESDAY,
        findingsIn: 0
      })
    }
    expect(store.triageRunsSince('bot-1', WEDNESDAY)).toEqual({ total: 2, urgent: 1 })
    expect(store.closeAbandoned().runs).toBe(3)
  })

  it('lets a failed run spend no budget, and counts failures until one ends well', () => {
    const run = (sessionId: string, at: number, error?: string, trigger = 'delta' as const) => {
      store.beginTriage({ sessionId, botId: 'bot-1', trigger, startedAt: at, findingsIn: 1 })
      store.endTriage(sessionId, at + 1, error)
    }
    expect(store.triageRecord('bot-1')).toEqual({
      lastReadAt: null,
      failures: 0,
      lastFailedAt: null
    })
    run('a', WEDNESDAY)
    run('b', WEDNESDAY + 10, 'failed')
    run('c', WEDNESDAY + 20, 'timed_out')
    run('d', WEDNESDAY + 30, 'interrupted')
    expect(store.triageRunsSince('bot-1', WEDNESDAY)).toEqual({ total: 2, urgent: 0 })
    expect(store.triageRecord('bot-1')).toEqual({
      lastReadAt: WEDNESDAY,
      failures: 2,
      lastFailedAt: WEDNESDAY + 21
    })
    expect(store.triageRecord('bot-2').failures).toBe(0)
    run('e', WEDNESDAY + 40)
    expect(store.triageRecord('bot-1')).toMatchObject({
      lastReadAt: WEDNESDAY + 40,
      failures: 0
    })
  })

  it('forgets everything of a deleted bot and nothing of another', () => {
    foundIn(store, madeGoal(store))
    foundIn(store, madeGoal(store, { botId: 'bot-2' }))
    store.forgetBot('bot-1')
    expect([store.goals('bot-1'), store.listFindings('bot-1')]).toEqual([[], []])
    expect([store.goals('bot-2').length, store.listFindings('bot-2').length]).toEqual([1, 1])
  })
})
