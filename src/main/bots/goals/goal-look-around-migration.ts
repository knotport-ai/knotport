// A bot's Look around as its default goal: what it looks for, what it had open and what its owner
// dismissed, carried over once. Its setting stays on the bot, and the goal follows it.
import type { Bot } from '../../../shared/bot-types'
import {
  botLookAround,
  lookAroundSupported,
  type BotLookAround
} from '../../../shared/bots/bot-look-around'
import { GOAL_CADENCE_DEFAULTS } from '../../../shared/bots/bot-goal-cadence'
import { GOAL_LIMITS, GOAL_TIMES, type Goal, type GoalPatch } from '../../../shared/bots/bot-goals'
import type { BotLookState } from '../bot-look-around-state'
import type { GoalCarriedSuggestion } from './goal-store'
import type { GoalStoreRemote } from './goal-store-ops'

export const DEFAULT_GOAL_TITLE = 'Look around'
const DEFAULT_GOAL_INTENT = 'Bring up anything that is waiting on you.'

type DefaultGoalSetting = Required<Pick<GoalPatch, 'intent' | 'status' | 'cadence'>>

/** What the default goal says for a Look around setting. */
export function defaultGoalOf(
  setting: BotLookAround,
  current?: Pick<Goal, 'cadence'>
): DefaultGoalSetting {
  return {
    intent: setting.focus.trim().slice(0, GOAL_LIMITS.intent) || DEFAULT_GOAL_INTENT,
    status: setting.on ? 'active' : 'paused',
    cadence: {
      ...(current?.cadence ?? GOAL_CADENCE_DEFAULTS),
      weekdaysOnly: setting.weekdaysOnly
    }
  }
}

/** A suggestion as a proposal says it: its link goes with the reason. */
export function suggestionAsProposal(suggestion: {
  title: string
  why: string
  ask: string
  link?: string
}): { title: string; why: string; ask: string } {
  const { title, why, ask, link } = suggestion
  const withLink = link ? `${why} ${link}` : why
  return { title, ask, why: withLink.length <= GOAL_LIMITS.why ? withLink : why }
}

/** What its owner can still start or dismiss in Up next. */
export const openSuggestions = (look: BotLookState, since = 0): GoalCarriedSuggestion[] =>
  look.suggestions
    .filter((entry) => entry.status === 'open' && entry.createdAt > since)
    .map((entry) => ({
      said: suggestionAsProposal(entry),
      suggestion: { id: entry.id, ...(entry.link ? { link: entry.link } : {}) }
    }))

export async function syncDefaultGoal(
  store: Pick<GoalStoreRemote, 'defaultGoal' | 'updateGoal' | 'migrateDefaultGoal'>,
  bot: Bot,
  look: BotLookState,
  now: number
): Promise<'made' | 'updated' | 'kept'> {
  if (!lookAroundSupported(bot.agent)) {
    return 'kept'
  }
  const goal = await store.defaultGoal(bot.id)
  const wanted = defaultGoalOf(botLookAround(bot), goal ?? undefined)
  if (goal) {
    const same =
      goal.intent === wanted.intent &&
      goal.status === wanted.status &&
      goal.cadence.weekdaysOnly === wanted.cadence.weekdaysOnly
    if (same) {
      return 'kept'
    }
    await store.updateGoal(bot.id, goal.id, wanted, now)
    return 'updated'
  }
  const { status, ...said } = wanted
  const made = await store.migrateDefaultGoal(
    {
      botId: bot.id,
      kind: 'default',
      draft: {
        ...said,
        title: DEFAULT_GOAL_TITLE,
        autonomy: 'observe',
        allowedActions: [],
        probes: []
      },
      scope: { repos: [], places: [], worktree: 'isolated' },
      origin: { path: 'migration' },
      probes: [],
      // It has been running all along, so it needs no trial week.
      calibrates: false,
      status
    },
    {
      open: openSuggestions(look, now - GOAL_TIMES.queuedProposal),
      dismissed: look.dismissals
        .filter((entry) => entry.at > now - GOAL_TIMES.notNow)
        .map(({ title, at }) => ({ title, at }))
    },
    now
  )
  return made ? 'made' : 'kept'
}
