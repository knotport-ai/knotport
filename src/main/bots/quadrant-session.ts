import type { BotLookAroundStore } from './bot-look-around-store'
import {
  dreamSessionPrefix,
  goalPrepSessionPrefix,
  isQuadrantSession,
  lookAroundSessionPrefix
} from '../../shared/bots/bot-internal-session'

export { isQuadrantSession, quadrantSessionPrefix } from '../../shared/bots/bot-internal-session'

export function botBackgroundPolicy(
  runs: Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp' | 'lookTurnIsQuiet'>
) {
  return {
    readOnlySession: (id: string) => {
      if (
        isQuadrantSession(id) ||
        id.startsWith(dreamSessionPrefix) ||
        runs.botOfTidyUp(id) !== null
      ) {
        return 'reply-only' as const
      }
      if (id.startsWith(goalPrepSessionPrefix)) {
        return 'goal-prep' as const
      }
      return id.startsWith(lookAroundSessionPrefix) || runs.botOfLook(id) !== null
        ? ('look-around' as const)
        : null
    },
    quietTurnEnd: (id: string, outcome: 'success' | 'failure', usageLimited?: boolean) =>
      isQuadrantSession(id) || runs.lookTurnIsQuiet(id, outcome, usageLimited === true)
  }
}
