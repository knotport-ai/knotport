// Making and changing goals: the owner's word applies, a bot's waits in front of them.
import type { BotGoalConfirmParams } from '../../../../shared/rpc-contract/bots-goals-params'
import type { Bot } from '../../../../shared/bot-types'
import type { Goal, GoalDraft, GoalPatch, GoalSuggestion } from '../../../../shared/bots/bot-goals'
import { goalConfirmBody } from '../../../../shared/bots/bot-goal-cards'
import { writeInChat } from '../../../bots/bot-chat-status-line'
import { settleOwedItems } from '../../../bots/goals/goal-briefed-item'
import { githubNameOf } from '../../../bots/goals/goal-host-prep'
import { goalScopeOf } from '../../../bots/goals/goal-scope'
import {
  GOAL_REFUSALS,
  type GoalOutcome,
  GOAL_SUGGESTION_REFUSALS
} from '../../../bots/goals/goal-store-types'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import { InvalidArgumentError, type RpcContext } from '../core'
import { goalChanger, goalOwner } from './bots-goals-caller'
import { goalView } from './bots-goals-views'

type Runtime = RpcContext['runtime']

export function accepted<T extends { ok: boolean }>(outcome: T): Extract<T, { ok: true }> {
  if (!outcome.ok) {
    const refusal = 'refusal' in outcome ? String(outcome.refusal) : 'refused'
    throw new InvalidArgumentError(refusal)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ok was just checked, which TypeScript does not carry to a generic.
  return outcome as Extract<T, { ok: true }>
}

/** Refused before anyone is asked to confirm it, so an owner never says yes to nothing. */
export function assertOpenDraft(draft: GoalDraft): void {
  if (draft.groupConversationId != null) {
    throw new InvalidArgumentError(GOAL_REFUSALS.group)
  }
}

export async function goalOf(runtime: Runtime, bot: Bot, goalId: string): Promise<Goal> {
  const goal = await runtime.goals.goal(goalId)
  if (goal?.botId !== bot.id) {
    throw new InvalidArgumentError(GOAL_REFUSALS.gone)
  }
  return goal
}

/** The default goal follows the bot's Look around setting, so its half of a change goes there. */
async function applyPatch(
  runtime: Runtime,
  bot: Bot,
  goal: Goal,
  patch: GoalPatch,
  write: () => Promise<GoalOutcome>
): Promise<Goal> {
  if (goal.kind === 'default' && patch.status === 'archived') {
    throw new InvalidArgumentError(GOAL_REFUSALS.defaultGoal)
  }
  const { goal: saved } = accepted(await write())
  if (saved.status === 'archived') {
    // What it still asked ended with it; a restart here leaves the rest for the next minute.
    await settleOwedItems(runtime)
  }
  const { status, intent, cadence } = patch
  if (goal.kind === 'default' && (status || intent !== undefined || cadence)) {
    await runtime.bots.update(bot.id, () => ({
      lookAround: {
        ...(status ? { on: status === 'active' } : {}),
        ...(intent !== undefined ? { focus: intent } : {}),
        ...(cadence ? { weekdaysOnly: cadence.weekdaysOnly } : {})
      }
    }))
  }
  return saved
}

async function settled(runtime: Runtime, bot: Bot): Promise<void> {
  const engine = runtimeGoals(runtime)
  await engine.refreshTriggers()
  engine.changed(bot.id)
}

export async function confirm(params: BotGoalConfirmParams, context: RpcContext) {
  const { runtime } = context
  const { bot } = goalOwner(context, params.botId)
  const suggestion = await runtime.goals.suggestion(bot.id, params.suggestionId)
  if (suggestion?.state !== 'open') {
    throw new InvalidArgumentError(GOAL_SUGGESTION_REFUSALS.gone)
  }
  const goal = await confirmed(runtime, bot, suggestion, params.edits ?? {})
  // Turned on from the shelf, where no chat card stood: the Home Chat keeps the receipt.
  if (suggestion.origin === 'shelf') {
    writeInChat(
      bot.chatSessionId ?? undefined,
      goalConfirmBody({ botId: bot.id, suggestionId: suggestion.id, title: goal.title }),
      'goal-card'
    )
  }
  await settled(runtime, bot)
  return { goal: goalView(goal, Date.now()) }
}

async function confirmed(
  runtime: Runtime,
  bot: Bot,
  suggestion: GoalSuggestion,
  edits: GoalPatch
): Promise<Goal> {
  const { draft } = suggestion
  if (draft.kind === 'change') {
    const patch = { ...draft.patch, ...edits }
    return applyPatch(runtime, bot, await goalOf(runtime, bot, draft.goalId), patch, () =>
      runtime.goals.confirmSuggestion(bot.id, suggestion.id, { goalId: draft.goalId, patch })
    )
  }
  const goal = { ...draft.goal, ...edits }
  // Read now, at the owner's yes: nothing older than this moment is ever brought up.
  const { probes } = accepted(await runtimeGoals(runtime).probes.start(bot.id, goal.probes))
  const repos = new Map(runtime.listRepos().map((repo) => [repo.path, githubNameOf(repo)]))
  const { goal: made } = accepted(
    await runtime.goals.confirmSuggestion(bot.id, suggestion.id, {
      create: {
        botId: bot.id,
        kind: 'custom',
        draft: goal,
        scope: goalScopeOf(goal, (path) => repos.get(path) ?? null),
        origin: {
          path: suggestion.origin === 'shelf' ? 'suggestion' : suggestion.origin,
          ref: suggestion.id
        },
        probes,
        calibrates: true
      }
    })
  )
  return made
}

/** Applies the owner's change, or puts a bot's in front of them. */
export async function change(
  params: { botId?: string; callerSessionId?: string; goalId: string; patch: GoalPatch },
  context: RpcContext
) {
  const { runtime } = context
  const changer = goalChanger(params, context)
  const { bot } = changer
  const goal = await goalOf(runtime, bot, params.goalId)
  if (changer.by === 'owner') {
    const saved = await applyPatch(runtime, bot, goal, params.patch, () =>
      runtime.goals.updateGoal(bot.id, goal.id, params.patch)
    )
    await settled(runtime, bot)
    return { goal: goalView(saved, Date.now()) }
  }
  if (goal.kind === 'default' && params.patch.status === 'archived') {
    throw new InvalidArgumentError(GOAL_REFUSALS.defaultGoal)
  }
  const { suggestion } = accepted(
    await runtime.goals.suggestGoal(bot.id, {
      title: goal.title,
      intent: params.patch.intent ?? goal.intent,
      preview: '',
      draft: { kind: 'change', goalId: goal.id, patch: params.patch },
      origin: 'chat'
    })
  )
  writeInChat(
    changer.sessionId,
    goalConfirmBody({
      botId: bot.id,
      suggestionId: suggestion.id,
      title: goal.title,
      change: true
    }),
    'goal-card'
  )
  runtimeGoals(runtime).changed(bot.id)
  return { suggestion }
}
