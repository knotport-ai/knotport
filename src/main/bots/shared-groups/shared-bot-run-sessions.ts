// Which session each shared run (a People DM, unified group or Private Mode turn) last ran in. A confined
// turn's session id is derived when it starts, so nothing outside the turn can work it out. Kept in
// memory on the bot's own computer; it is never published with the run.

const KEPT_RUNS = 256

const sessions = new Map<string, { botId: string; sessionId: string }>()

export function recordSharedBotRunSession(runId: string, botId: string, sessionId: string): void {
  sessions.delete(runId)
  sessions.set(runId, { botId, sessionId })
  for (const oldest of sessions.keys()) {
    if (sessions.size <= KEPT_RUNS) {
      break
    }
    sessions.delete(oldest)
  }
}

export function sharedBotRunSessionId(runId: string, botId: string): string | null {
  const run = sessions.get(runId)
  return run?.botId === botId ? run.sessionId : null
}

export function resetSharedBotRunSessionsForTest(): void {
  sessions.clear()
}
