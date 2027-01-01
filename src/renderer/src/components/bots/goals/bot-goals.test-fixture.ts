// Sample goals for fixtures and tests: one a week old, one still in its first week, and the default.
import {
  effectiveGoalAutonomy,
  type Goal,
  type GoalFinding,
  type GoalSuggestion
} from '../../../../../shared/bots/bot-goals'
import { GOAL_CADENCE_DEFAULTS } from '../../../../../shared/bots/bot-goal-cadence'
import type {
  BotGoalDetail,
  BotGoalsRead,
  GoalListEntry,
  GoalProposalView
} from '../../../../../shared/bots/bot-goal-views'

const MINUTE = 60_000
const DAY = 86_400_000
export const goalsNow = Date.now()

export function sampleGoal(
  rest: Partial<Goal> & Pick<Goal, 'id' | 'title'>,
  open: Partial<Pick<GoalListEntry, 'openProposals' | 'presentedProposals' | 'checkedAt'>> = {}
): GoalListEntry {
  const goal: Goal = {
    botId: 'bot-cos',
    kind: 'custom',
    intent: rest.title,
    autonomy: 'observe',
    status: 'active',
    cadence: GOAL_CADENCE_DEFAULTS,
    scope: { repos: [], places: [], worktree: 'isolated' },
    allowedActions: [],
    groupConversationId: null,
    origin: { path: 'chat' },
    observeUntil: null,
    createdAt: goalsNow - 20 * DAY,
    updatedAt: goalsNow - DAY,
    version: 1,
    ...rest
  }
  return {
    ...goal,
    now: effectiveGoalAutonomy(goal, goalsNow),
    openProposals: 0,
    presentedProposals: 0,
    checkedAt: goalsNow - 12 * MINUTE,
    ...open
  }
}

export function sampleProposal(
  rest: Partial<GoalProposalView> & Pick<GoalProposalView, 'id' | 'title'>
): GoalProposalView {
  return {
    goalId: 'g-ci',
    clusterId: null,
    proposalKey: rest.id,
    why: 'It failed 6 of the last 20 runs, always on the same reconnect step.',
    ask: rest.title,
    actionKind: 'draft_pr',
    blastRadius: {
      where: { kind: 'repo', repo: 'acme/api', branch: 'fix/reconnect-test' },
      reach: 'draft_external',
      onAccept: 'draft_pr_ready_for_review',
      neverAutoMergesOrSends: true
    },
    urgency: 'digest',
    rank: 1,
    state: 'presented',
    itemUid: `item-${rest.id}`,
    dispatchId: null,
    digestId: 'd1',
    prepState: null,
    prepAttempts: 0,
    prepFailure: null,
    preparedText: null,
    prUrl: null,
    expiresAt: null,
    createdAt: goalsNow - 40 * MINUTE,
    presentedAt: goalsNow - 30 * MINUTE,
    resolvedAt: null,
    evidenceCount: 4,
    handledAlone: false,
    item: { snoozedUntil: null, othersLastEventId: 'e7' },
    ...rest
  }
}

export function sampleSuggestion(
  rest: Partial<GoalSuggestion> & Pick<GoalSuggestion, 'id' | 'title'>
): GoalSuggestion {
  return {
    botId: 'bot-cos',
    intent: rest.title,
    preview: 'Would have flagged 3 issues with no owner since Monday.',
    draft: {
      kind: 'create',
      goal: {
        title: rest.title,
        intent: rest.title,
        autonomy: 'observe',
        allowedActions: [],
        probes: []
      }
    },
    origin: 'shelf',
    state: 'open',
    createdAt: goalsNow - DAY,
    resolvedAt: null,
    ...rest
  }
}

export function sampleFinding(
  rest: Partial<GoalFinding> & Pick<GoalFinding, 'id' | 'summary'>
): GoalFinding {
  return {
    botId: 'bot-cos',
    source: 'github',
    dedupeKey: rest.id,
    clusterId: null,
    url: 'https://github.com/acme/api/actions',
    occurredAt: goalsNow - 90 * MINUTE,
    firstSeenAt: goalsNow - 90 * MINUTE,
    lastReinforcedAt: goalsNow - 90 * MINUTE,
    reinforcements: 0,
    weight: 1,
    disclosure: 'L0',
    audience: 'personal',
    urgentCandidate: false,
    state: 'live',
    ...rest
  }
}

export const lookAroundGoal = sampleGoal({
  id: 'g-default',
  title: 'Look around',
  kind: 'default',
  origin: { path: 'migration' }
})
export const ciGoal = sampleGoal(
  {
    id: 'g-ci',
    title: 'Keep CI on main green',
    intent: 'Watch CI on main and find the flaky tests worth fixing.',
    autonomy: 'prep'
  },
  { openProposals: 1, presentedProposals: 1 }
)
export const newGoal = sampleGoal({
  id: 'g-new',
  title: 'Unanswered questions in #support',
  intent: 'Bring me questions in #support nobody answered within a day.',
  autonomy: 'auto_safe',
  allowedActions: ['item_manage'],
  observeUntil: goalsNow + 5.5 * DAY
})

export const sampleGoals: BotGoalsRead = {
  goals: [lookAroundGoal, ciGoal, newGoal],
  suggestions: [
    sampleSuggestion({ id: 's-triage', title: 'Triage new issues in the API project' })
  ],
  nextDigestAt: goalsNow + 3 * 60 * MINUTE
}

/** The same goals with `count` proposals in front of the owner, most of them from one goal. */
export function goalsWaiting(count: number): BotGoalsRead {
  const fromNew = Math.min(2, Math.max(0, count - 1))
  const waiting = new Map([
    [ciGoal.id, count - fromNew],
    [newGoal.id, fromNew]
  ])
  return {
    ...sampleGoals,
    goals: sampleGoals.goals.map((goal) => {
      const presentedProposals = waiting.get(goal.id) ?? 0
      return { ...goal, openProposals: presentedProposals, presentedProposals }
    })
  }
}

export const flakyProposal = sampleProposal({
  id: 'p-flaky',
  title: 'Fix the flaky relay reconnect test'
})

export const ciDetail: BotGoalDetail = {
  goal: ciGoal,
  probes: [
    {
      id: 'probe',
      adapter: 'github_poll',
      target: { repo: 'acme/api' },
      watermarkAt: goalsNow,
      urgentWhen: [],
      failures: 0,
      backoffUntil: null
    }
  ],
  proposals: [
    flakyProposal,
    sampleProposal({
      id: 'p-old',
      title: 'Rerun the failed nightly build',
      state: 'done',
      handledAlone: true,
      resolvedAt: goalsNow - 2 * DAY
    })
  ],
  runsToday: { total: 1, urgent: 0 }
}

export const sampleFindings: GoalFinding[] = [
  sampleFinding({ id: 'f1', summary: 'CI failed on main: relay reconnect timed out' }),
  sampleFinding({
    id: 'f2',
    summary: 'Nora in #eng: “is anyone looking at the red build?”',
    source: 'slack',
    url: null,
    occurredAt: goalsNow - 300 * MINUTE
  }),
  sampleFinding({
    id: 'f3',
    summary: 'ENG-212 is In Progress: Relay drops on reconnect',
    source: 'linear',
    url: 'https://linear.app/acme/issue/ENG-212',
    occurredAt: goalsNow - 420 * MINUTE
  }),
  sampleFinding({
    id: 'f4',
    summary: 'CI failed on #418: relay reconnect timed out',
    occurredAt: goalsNow - 26 * 60 * MINUTE
  })
]

/** Each read the goals view and the chat cards make, answered with the samples. */
export const sampleGoalResults: Record<string, unknown> = {
  'bots.goals.list': sampleGoals,
  'bots.goals.show': ciDetail,
  'bots.proposals.list': { proposals: [flakyProposal] },
  'bots.findings.list': { findings: sampleFindings }
}
