// Which Superagent's briefing shows a bot's proposals, for the places that say so.
import { useMemo } from 'react'
import { useBots } from '@/lib/bot-catalog'
import type { Bot } from '../../../../../shared/bot-types'
import { BOTS_GOAL_ROLLUP_RUNTIME_CAPABILITY } from '../../../../../shared/bot-runtime-capabilities'
import { briefingSuperagents, goalRollupTarget } from '../../../../../shared/bots/bot-goal-rollup'
import { botHostTakes } from '../bot-host-capability'

export type GoalRollupRoute = {
  /** Null when they come in the bot's own chat. The bot itself, for a Superagent. */
  target: Bot | null
  /** Superagents on the bot's computer that could hold a briefing; only exactly one ever does. */
  able: number
}

/** Null for a computer whose Knotport keeps no briefings. */
export function useGoalRollupRoute(bot: Bot): GoalRollupRoute | null {
  const listed = useBots()
  const takes = botHostTakes(bot, BOTS_GOAL_ROLLUP_RUNTIME_CAPABILITY)
  return useMemo(() => {
    if (!takes) {
      return null
    }
    const bots = listed.filter(({ hostId }) => hostId === bot.hostId)
    return { target: goalRollupTarget(bot, bots), able: briefingSuperagents(bots).length }
  }, [bot, listed, takes])
}
