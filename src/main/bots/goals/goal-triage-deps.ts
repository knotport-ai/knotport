// What judging a bot's findings needs from the host around it.
import type { Bot } from '../../../shared/bot-types'
import type { BotScope } from '../scope/bot-scope'
import type { GoalDraftCheck, GoalDraftSaid } from './goal-draft-facts'
import type { GoalRunEnd } from './goal-run-session'
import type { GoalStoreRemote } from './goal-store-ops'
import type { GoalAdmissionReading } from './goal-triage-admission'

export type GoalHostReading = Omit<
  GoalAdmissionReading,
  'runsToday' | 'coolingDown' | 'lastChance' | 'busy'
>

export type GoalTriageDeps = {
  store: () => GoalStoreRemote
  reading: (bot: Bot) => Promise<GoalHostReading>
  /** Another turn or background run of the bot is going. */
  busy: (bot: Bot) => boolean
  /** A digest slot came while the goal had nothing for it. */
  passedQuietly: (goalId: string, slotKey: string) => boolean
  run: (bot: Bot, run: { sessionId: string; title: string; text: string }) => Promise<GoalRunEnd>
  preferences: (bot: Bot) => Promise<{ goalId: string; text: string }[]>
  /** What the bot looks after now, and what the others here do. */
  scopeOf: (bot: Bot) => Promise<BotScope>
  connectors: (bot: Bot) => string[]
  /** What the host knows of a draft: who would do it, what it is about and what is already open. */
  facts: (bot: Bot, said: GoalDraftSaid) => Promise<GoalDraftCheck>
  now: () => number
}
