import type { StructuredAgentSessionState } from '../../../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import { projectStructuredAgentSessionStatusState } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import { isActionableStructuredAgentSessionPrompt } from '../../../../../../shared/agent-session/view/structured-agent-session-live-turn'
import { rowsBesideStreamedText } from '../../../../../../shared/agent-session/view/structured-agent-session-streamed-text-rows'
import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'

import { structuredVisibleReply } from '../../../../../../shared/agent-session/requests/structured-visible-reply'

type ReadObservation = { observationKey: string; observedTurnId?: string; observedTurnAt?: number }
const observations = new WeakMap<StructuredAgentSessionState, ReadObservation>()
type ObservedInputs = Pick<
  StructuredAgentSessionState,
  'submissions' | 'fence' | 'actionablePromptIds'
>
// The key never reads reply text, so a streaming reply reuses the answer for its rows.
const byRows = new WeakMap<
  readonly AgentJournalRenderItem[],
  { inputs: ObservedInputs; epoch: string | undefined; observation: ReadObservation }
>()

export function structuredAttentionReadObservation(
  state: StructuredAgentSessionState
): ReadObservation {
  const cached = observations.get(state)
  if (cached !== undefined) {
    return cached
  }
  const rows = rowsBesideStreamedText(state.items)
  const prior = byRows.get(rows)
  if (
    prior &&
    prior.epoch === state.cursor?.epoch &&
    prior.inputs.submissions === state.submissions &&
    prior.inputs.fence === state.fence &&
    prior.inputs.actionablePromptIds === state.actionablePromptIds
  ) {
    observations.set(state, prior.observation)
    return prior.observation
  }
  const projection = projectStructuredAgentSessionStatusState(
    rows,
    state.submissions,
    state.fence ?? undefined
  )
  const request = projection.latestRequest
  const reply = structuredVisibleReply(state.items)
  const observationKey = JSON.stringify([
    state.cursor?.epoch,
    // The host's answer where it gives one: a prompt an agent that ended raised waits on no one.
    projection.pendingPromptIds.filter((itemId) =>
      isActionableStructuredAgentSessionPrompt(itemId, state.actionablePromptIds)
    ),
    reply?.observedTurnId,
    reply?.observedTurnAt,
    request?.turnState !== 'running' ? [request?.kind, request?.id, request?.outcome] : null
  ])
  const observation: ReadObservation = {
    observationKey,
    ...reply
  }
  observations.set(state, observation)
  const { submissions, fence, actionablePromptIds } = state
  byRows.set(rows, {
    inputs: { submissions, fence, actionablePromptIds },
    epoch: state.cursor?.epoch,
    observation
  })
  return observation
}
