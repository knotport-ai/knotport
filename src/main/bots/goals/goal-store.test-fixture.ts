// A goal store in memory, and the inputs tests give it.
import { GoalDraftSchema, GoalScopeSchema, type Goal } from '../../../shared/bots/bot-goals'
import type { Bot } from '../../../shared/bot-types'
import type { GoalFindingInput } from './goal-findings'
import type { GoalProposalInput } from './goal-proposals'
import { callGoalStoreOp, GOAL_STORE_OPS, type GoalStoreRemote } from './goal-store-ops'
import { GoalStore } from './goal-store'
import type { GoalCreateInput } from './goal-store-types'

export const DAY = 24 * 60 * 60 * 1000
/** A Wednesday, 10:00 on the host's clock. */
export const WEDNESDAY = new Date(2026, 5, 10, 10, 0).getTime()

/** Every op as the main side calls it, answered by a real store. */
export function remoteOf(store: GoalStore): GoalStoreRemote {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: one async function per listed op, which is what GoalStoreRemote is.
  return Object.fromEntries(
    GOAL_STORE_OPS.map((op) => [
      op,
      // A structured clone, as the worker boundary makes.
      async (...args: unknown[]) => structuredClone(callGoalStoreOp(store, op, args))
    ])
  ) as unknown as GoalStoreRemote
}

export function goalInput(
  over: Partial<GoalCreateInput> & { title?: string } = {}
): GoalCreateInput {
  const { title = 'Watch releases', ...rest } = over
  return {
    botId: 'bot-1',
    kind: 'custom',
    draft: GoalDraftSchema.parse({ title, intent: 'Say when a release is blocked.' }),
    scope: GoalScopeSchema.parse({ repos: ['acme/api'] }),
    origin: { path: 'chat' },
    probes: [],
    calibrates: false,
    ...rest
  }
}

export function madeGoal(
  store: GoalStore,
  over: Parameters<typeof goalInput>[0] = {},
  now = WEDNESDAY
): Goal {
  const outcome = store.createGoal(goalInput(over), now)
  if (!outcome.ok) {
    throw new Error(outcome.refusal)
  }
  return outcome.goal
}

export function findingInput(
  goalId: string,
  over: Partial<GoalFindingInput> = {}
): GoalFindingInput {
  return {
    source: 'github',
    key: 'pr_opened:acme/api#1',
    summary: 'Pull request opened in acme/api#1',
    occurredAt: WEDNESDAY,
    weight: 1,
    goalIds: [goalId],
    ...over
  }
}

/** Records one finding and returns its id. */
export function foundIn(
  store: GoalStore,
  goal: Goal,
  over: Partial<GoalFindingInput> = {},
  now = WEDNESDAY
): string {
  const outcome = store.recordBotFinding(goal.botId, findingInput(goal.id, over), now)
  if (!outcome.ok) {
    throw new Error(outcome.refusal)
  }
  return outcome.findingId
}

export function proposalInput(
  goalId: string,
  evidence: readonly string[],
  over: Partial<GoalProposalInput> = {}
): GoalProposalInput {
  return {
    goalId,
    title: 'Fix the failing release',
    why: 'CI failed on the release branch.',
    ask: 'Fix the release build.',
    actionKind: 'suggest',
    urgency: 'digest',
    evidence,
    ...over
  }
}

export function goalBot(over: Partial<Bot> = {}): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: goals read only a bot's id, name and agent here.
  return { id: 'bot-1', name: 'Pip', agent: 'claude', ...over } as Bot
}

export const openGoalStore = (): GoalStore => GoalStore.open(':memory:')
