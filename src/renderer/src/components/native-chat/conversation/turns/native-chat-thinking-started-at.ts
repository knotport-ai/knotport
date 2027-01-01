import type { AgentSessionLatestTurn } from '../../../../../../shared/agent-session/agent-session-wire'

/** `thinkingSince`, which the host stamped, on this client's clock. The running turn's start is known on
 *  both, so the two are never subtracted from each other; null, to count from when the thought is first
 *  seen, where it is not. */
export function nativeChatThinkingStartedAt(
  thinkingSince: number | null,
  latestTurn: AgentSessionLatestTurn | null | undefined,
  workingStartedAt: number | null | undefined
): number | null {
  const turn = latestTurn?.turn
  if (
    thinkingSince === null ||
    workingStartedAt == null ||
    turn?.state !== 'running' ||
    turn.startedAt === undefined
  ) {
    return null
  }
  return workingStartedAt + Math.max(0, thinkingSince - turn.startedAt)
}
