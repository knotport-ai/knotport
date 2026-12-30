// What the owner's answers to proposals teach: Dream writes each goal's as one preference in the
// bot's memory, which later triage runs read for that goal alone.
import type { Bot } from '../../../shared/bot-types'
import type { MemoryEntry } from '../../../shared/bot-memory/ledger'
import { GOAL_TIMES, type GoalFeedbackKind } from '../../../shared/bots/bot-goals'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { botHomeFolder } from '../bot-home'
import type { GoalFeedbackRecord } from './goal-store-rows'

const SCOPE = 'goal:'
/** Titles one preference names. */
const TITLES = 5

export const goalMemoryScope = (goalId: string): string => `${SCOPE}${goalId}`

/** One preference per goal and kind of answer. A single "not now", or putting one off once, is about
 *  timing, so either takes two. */
export function goalPreferenceTexts(
  feedback: readonly Pick<GoalFeedbackRecord, 'goalId' | 'kind' | 'title'>[]
): { goalId: string; text: string }[] {
  const groups = new Map<string, { goalId: string; kind: string; titles: string[] }>()
  for (const { goalId, kind, title } of feedback) {
    if (goalId === null) {
      continue
    }
    const key = `${goalId}\n${kind}`
    const group = groups.get(key) ?? { goalId, kind, titles: [] }
    group.titles.push(JSON.stringify(inlineUntrusted(title, 80)))
    groups.set(key, group)
  }
  return [...groups.values()].flatMap(({ goalId, kind, titles }) => {
    const about = [...new Set(titles)].slice(-TITLES).join('; ')
    switch (kind) {
      case 'less_like_this':
        return [{ goalId, text: `The owner wants fewer proposals like: ${about}` }]
      case 'auto_draft_next':
        return [{ goalId, text: `The owner wants a draft ready with proposals like: ${about}` }]
      case 'accepted':
        return [{ goalId, text: `The owner takes up proposals like: ${about}` }]
      case 'not_now':
        return titles.length > 1
          ? [{ goalId, text: `The owner keeps passing on proposals like: ${about}` }]
          : []
      case 'snooze':
        return titles.length > 1
          ? [{ goalId, text: `The owner often puts off until later proposals like: ${about}` }]
          : []
      default:
        return []
    }
  })
}

const ABOUT_TIMING: ReadonlySet<string> = new Set<GoalFeedbackKind>(['not_now', 'snooze'])

/** A lone recent "not now" or snooze stays owed: another one for the same goal gives it a meaning. */
export function settledFeedbackIds(
  feedback: readonly Pick<GoalFeedbackRecord, 'id' | 'goalId' | 'kind' | 'at'>[],
  now: number
): number[] {
  return feedback
    .filter(
      (entry) =>
        !ABOUT_TIMING.has(entry.kind) ||
        now - entry.at > GOAL_TIMES.notNow ||
        feedback.filter(({ goalId, kind }) => goalId === entry.goalId && kind === entry.kind)
          .length > 1
    )
    .map(({ id }) => id)
}

export async function goalPreferences(
  runtime: KnotportRuntimeService,
  bot: Bot
): Promise<{ goalId: string; text: string }[]> {
  const ledger = await runtime.bots.memory.ensureReady(bot.id, botHomeFolder(bot))
  return ledger.active
    .filter((entry: MemoryEntry) => entry.kind === 'preference' && entry.scope?.startsWith(SCOPE))
    .slice(-50)
    .map((entry) => ({ goalId: entry.scope!.slice(SCOPE.length), text: entry.text }))
}

/** Writes what is owed, then marks it written: a crash between the two repeats a write the memory
 *  recognises as already there. */
export async function consolidateGoalFeedback(
  runtime: KnotportRuntimeService,
  bot: Bot
): Promise<number> {
  const owed = await runtime.goals.owedFeedback(bot.id)
  if (owed.length === 0) {
    return 0
  }
  const preferences = goalPreferenceTexts(owed)
  for (const { goalId, text } of preferences) {
    await runtime.bots.memory.add(
      bot.id,
      botHomeFolder(bot),
      { text, kind: 'preference', scope: goalMemoryScope(goalId) },
      { authority: 'owner', source: 'goal-feedback' }
    )
  }
  await runtime.goals.feedbackConsolidated(settledFeedbackIds(owed, Date.now()))
  return preferences.length
}
