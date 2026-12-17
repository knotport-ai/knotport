import type { BotLookAroundStore } from './bot-look-around-store'
// Durable identity keeps these tabless turns out of chat history and memory summaries after restart.
export const quadrantSessionPrefix = 'quadrant-scan-'
export const isQuadrantSession = (sessionId: string) => sessionId.startsWith(quadrantSessionPrefix)

export function botBackgroundPolicy(
  runs: Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp' | 'lookTurnIsQuiet'>
) {
  return {
    readOnlySession: (id: string) => {
      if (isQuadrantSession(id) || runs.botOfTidyUp(id) !== null) {
        return 'reply-only' as const
      }
      return runs.botOfLook(id) !== null ? ('look-around' as const) : null
    },
    quietTurnEnd: (id: string, outcome: 'success' | 'failure', usageLimited?: boolean) =>
      isQuadrantSession(id) || runs.lookTurnIsQuiet(id, outcome, usageLimited === true)
  }
}
