// Where a bot's proposals are shown: together in the briefing of the host's one Superagent, or in the
// bot's own Home Chat. Only where they are shown moves; each stays the proposal of the bot that made it.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { isChiefOfStaffBot, type BotChiefOfStaffConfig } from './chief-of-staff-policy'

export const GOAL_ROLLUP_MODES = ['superagent', 'direct'] as const
export type GoalRollupMode = (typeof GOAL_ROLLUP_MODES)[number]
export const GoalRollupModeSchema = lazyZodSchema(() => z.enum(GOAL_ROLLUP_MODES))

/** What deciding it reads of a bot. */
export type GoalRollupBot = {
  id: string
  paused: boolean
  chatSessionId: string | null
  chiefOfStaff?: BotChiefOfStaffConfig
  goalRollup?: GoalRollupMode
  goalUrgentDirect?: boolean
}

/** Every bot reports to the Superagent until its owner says otherwise. */
export const botGoalRollup = (bot: Pick<GoalRollupBot, 'goalRollup'>): GoalRollupMode =>
  bot.goalRollup ?? 'superagent'

/** A Superagent that can hold a briefing: on, reading other bots, and with a chat to write in. */
const holdsBriefings = (bot: GoalRollupBot): boolean =>
  isChiefOfStaffBot(bot) &&
  bot.chiefOfStaff?.scopes.bots === true &&
  !bot.paused &&
  bot.chatSessionId !== null

export const briefingSuperagents = <T extends GoalRollupBot>(bots: readonly T[]): T[] =>
  bots.filter(holdsBriefings)

/** The one bot this host's briefings go to. Null with none, and with two or more: guessing between
 *  them would put proposals where their owner may not look. `bots`: one host's. */
export function goalRollupSuperagent<T extends GoalRollupBot>(bots: readonly T[]): T | null {
  const able = briefingSuperagents(bots)
  return able.length === 1 ? able[0]! : null
}

/** The Superagent whose briefing shows this bot's proposals; null when they come in its own chat.
 *  The Superagent's own go in its own briefing, and another coordinator's never go to it, so no two
 *  can report to each other. */
export function goalRollupTarget<T extends GoalRollupBot>(
  bot: GoalRollupBot,
  bots: readonly T[]
): T | null {
  const superagent = goalRollupSuperagent(bots)
  if (!superagent || bot.id === superagent.id) {
    return superagent
  }
  return isChiefOfStaffBot(bot) || botGoalRollup(bot) === 'direct' ? null : superagent
}
