import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'

/** The item id of the turn a chat's agent runs now, as its host last published it; null with none. */
export function runningTurnItemId(sessionId: string): string | null {
  return getStructuredAgentSessionHost()?.publishedWork(sessionId)?.activeTurn?.item.itemId ?? null
}
