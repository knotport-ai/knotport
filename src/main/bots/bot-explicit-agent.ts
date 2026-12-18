import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
// A menu pick and its first send are separate operations. Reopening Home in between must not
// silently replace the pick. Bound abandoned empty chats and release a pick once the turn ends.
const picks = new WeakMap<KnotportRuntimeService, Map<string, string>>()

export function rememberExplicitAgent(
  runtime: KnotportRuntimeService,
  sessionId: string,
  agent: string
): void {
  let bySession = picks.get(runtime)
  if (!bySession) {
    bySession = new Map()
    picks.set(runtime, bySession)
  }
  bySession.delete(sessionId)
  bySession.set(sessionId, agent)
  if (bySession.size > 512) {
    const oldest = bySession.keys().next().value
    if (oldest !== undefined) {
      bySession.delete(oldest)
    }
  }
}

export function explicitSessionAgent(
  runtime: KnotportRuntimeService,
  sessionId: string
): string | undefined {
  return picks.get(runtime)?.get(sessionId)
}

export function clearExplicitAgent(
  runtime: KnotportRuntimeService,
  sessionId: string,
  agent?: string
): void {
  const bySession = picks.get(runtime)
  if (!bySession) {
    return
  }
  if (agent !== undefined && bySession.get(sessionId) !== agent) {
    return
  }
  bySession.delete(sessionId)
}
