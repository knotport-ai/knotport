// The one state machine of a bot run. The chat's live line, the durable run record on the bot's computer
// and the server's lease all speak of the same run, so they all move through these phases by one rule.
import { OWNER_APPROVAL_STEP_LABEL, type AgentRunState } from './agent-run-wire'

export type OpenAgentRunPhase =
  | 'queued'
  /** Its bot's computer is away; the run waits for it. */
  | 'awaiting_host'
  | 'starting'
  | 'running'
  | 'awaiting_approval'

export type EndedAgentRunPhase =
  | 'completed'
  | 'quiet'
  | 'failed'
  | 'canceled'
  /** Over, but nobody here was told how. */
  | 'ended'

export type AgentRunPhase = OpenAgentRunPhase | EndedAgentRunPhase

/**
 * Where news of a run came from.
 * - `queued`, `listed`, `claimed`: the server says the run is open now, whatever was known before.
 * - `progress`: something said along the way, which can arrive after the run already ended.
 * - `ended`: the server or this computer settled it.
 * - `inferred_end`: the server stopped listing it; how it ended is a guess.
 */
export type AgentRunEvidence =
  | 'queued'
  | 'listed'
  | 'claimed'
  | 'progress'
  | 'ended'
  | 'inferred_end'

const ENDED_PHASES: ReadonlySet<AgentRunPhase> = new Set<AgentRunPhase>([
  'completed',
  'quiet',
  'failed',
  'canceled',
  'ended'
])

export function isAgentRunPhaseEnded(phase: AgentRunPhase): phase is EndedAgentRunPhase {
  return ENDED_PHASES.has(phase)
}

export function agentRunPhaseOf(state: AgentRunState, stepLabel?: string | null): AgentRunPhase {
  switch (state) {
    case 'offline':
      return 'awaiting_host'
    case 'claimed':
      return 'starting'
    case 'working':
      return stepLabel === OWNER_APPROVAL_STEP_LABEL ? 'awaiting_approval' : 'running'
    case 'queued':
    case 'completed':
    case 'quiet':
    case 'failed':
    case 'canceled':
      return state
  }
}

/** Whether news carries an older version of the run than the one known. */
export function isOlderRunVersion(
  known: number | null | undefined,
  heard: number | undefined
): boolean {
  return known != null && heard !== undefined && heard < known
}

/** Whether news of a run changes what is known of it. A run that ended stays ended unless the server
 *  itself opens it again: a late heartbeat answer must not bring it back. */
export function agentRunEvidenceCounts(
  known: AgentRunPhase | null,
  evidence: AgentRunEvidence
): boolean {
  if (!known || !isAgentRunPhaseEnded(known)) {
    return true
  }
  // A guess gives way to anything heard of the run.
  return known === 'ended'
    ? evidence !== 'inferred_end'
    : evidence !== 'progress' && evidence !== 'inferred_end'
}
