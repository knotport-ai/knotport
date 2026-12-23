import type { AgentJournalTurnLifecycle } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurnOutcome } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import {
  completedStructuredAgentTurnSeconds,
  readStructuredAgentTurnTiming
} from '../../../shared/agent-session/view/structured-agent-session-turn-timing'
import { agentTurnVerdict } from '../../../shared/agent-status/lifecycle/agent-turn-outcome'
import { formatNativeChatTurnStatusLabel } from '../../../shared/native-chat/transcript/turns/native-chat-turn-status'

type SettledTurnBody = Partial<
  Pick<AgentJournalTurnLifecycle, 'startedAt' | 'requestedAt' | 'completedAt' | 'durationMs'>
> & { state?: string; outcome?: string }

/** The settled turn bar as the desktop chat words it, or undefined when no end was observed. */
export function settledTurnLabel(
  itemId: string,
  observedAt: number,
  body: SettledTurnBody
): { text: string; cutShort: boolean } | undefined {
  const { state, startedAt, requestedAt, completedAt, durationMs } = body
  if (state !== 'completed' && state !== 'interrupted') {
    return
  }
  const outcome = readAgentJournalTurnOutcome({ turnId: itemId, state, outcome: body.outcome })
  const turn: AgentJournalTurnLifecycle = {
    turnId: itemId,
    state,
    startedAt,
    requestedAt,
    completedAt,
    durationMs,
    ...(outcome ? { outcome } : {})
  }
  const timing = readStructuredAgentTurnTiming({ body: { kind: 'turn', ...turn }, observedAt })
  // A turn saved without a host start still has the provider's own measurement.
  const workedSeconds = timing
    ? completedStructuredAgentTurnSeconds(timing)
    : typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0
      ? Math.floor(durationMs / 1000)
      : null
  if (workedSeconds === null) {
    return
  }
  const verdict = agentTurnVerdict({ state, outcome })
  return {
    text: formatNativeChatTurnStatusLabel({
      workedSeconds,
      elapsedSeconds: 0,
      ...(verdict ? { verdict } : {})
    }),
    cutShort: verdict === 'failure' || verdict === 'cancellation' || verdict === 'superseded'
  }
}
