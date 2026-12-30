// Durable identities for private bot work. Older scheduling scans already use this prefix.
export const quadrantSessionPrefix = 'quadrant-scan-'
export const lookAroundSessionPrefix = 'bot-look-around-'
export const dreamSessionPrefix = 'bot-dream-'
// Both run as looks do, so every place that keeps a look out of chats keeps these out too.
export const goalTriageSessionPrefix = `${lookAroundSessionPrefix}goal-`
export const goalPrepSessionPrefix = `${goalTriageSessionPrefix}prep-`
/** The Superagent arranging a briefing: it only answers, and may propose nothing itself. */
export const goalBriefingSessionPrefix = `${goalTriageSessionPrefix}briefing-`

export const isQuadrantSession = (id: string) => id.startsWith(quadrantSessionPrefix)

export function isInternalBotSessionId(
  id: string,
  registered?: (sessionId: string) => boolean
): boolean {
  return (
    isQuadrantSession(id) ||
    id.startsWith(lookAroundSessionPrefix) ||
    id.startsWith(dreamSessionPrefix) ||
    registered?.(id) === true
  )
}
