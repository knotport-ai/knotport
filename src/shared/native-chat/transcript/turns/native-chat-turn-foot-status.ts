import type { NativeChatToolCallBlock } from '../../native-chat-types'
import type { NativeChatLiveLine } from '../row-content/native-chat-live-line'
import type { NativeChatLiveSteps } from './native-chat-live-steps'
import { nativeChatLoaderState, type AgentLoaderState } from './native-chat-loader-state'
import {
  describeNativeChatActiveTurnLabel,
  type NativeChatActiveTurnLabel
} from './native-chat-turn-status'

/** What the turn waits on a person for, and since when. */
export type NativeChatAwaitedPrompt = { kind: 'approval' | 'question'; since: number | null }

export type NativeChatFootLabel =
  | NativeChatActiveTurnLabel
  | { source: 'awaiting'; kind: NativeChatAwaitedPrompt['kind'] }
  | { source: 'tool'; call: NativeChatToolCallBlock }
  | { source: 'tools'; count: number }

export type NativeChatFootStatus = {
  label: NativeChatFootLabel
  loader: AgentLoaderState
  /** When this step began; null where no clock belongs beside the label. */
  stepStartedAt: number | null
}

/** The one live line at the foot of a turn: what the agent does now, and since when. */
export function describeNativeChatTurnFoot({
  line,
  awaiting,
  steps,
  turnStartedAt
}: {
  line: NativeChatLiveLine | null
  awaiting: NativeChatAwaitedPrompt | null
  steps: NativeChatLiveSteps
  turnStartedAt: number | null
}): NativeChatFootStatus {
  const begun =
    turnStartedAt === null || steps.lastEndedAt === null
      ? (turnStartedAt ?? steps.lastEndedAt)
      : Math.max(turnStartedAt, steps.lastEndedAt)
  if (awaiting) {
    return {
      label: { source: 'awaiting', kind: awaiting.kind },
      loader: nativeChatLoaderState({ kind: 'awaiting-person' }),
      stepStartedAt: awaiting.since
    }
  }
  const label = describeNativeChatActiveTurnLabel(line ?? { thinking: false, activityText: null })
  const live = nativeChatLoaderState({ kind: 'live', label })
  // The retry's own countdown is in its label, and Stop is over in a moment.
  if (label.source === 'retry' || (label.source === 'status' && label.key === 'stopping')) {
    return { label, loader: live, stepStartedAt: null }
  }
  const [first] = steps.running
  if (first && label.source !== 'compacting') {
    const starts = steps.running.flatMap(({ startedAt }) => startedAt ?? [])
    return {
      label:
        steps.running.length > 1
          ? { source: 'tools', count: steps.running.length }
          : { source: 'tool', call: first },
      loader: nativeChatLoaderState({ kind: 'tools-running' }),
      stepStartedAt: starts.length > 0 ? Math.min(...starts) : begun
    }
  }
  // A thought's own headline stands in for "Thinking"; it is still the agent thinking.
  const thinking = line?.thinking === true && label.source !== 'compacting'
  return {
    label,
    loader: thinking ? 'thinking' : live,
    stepStartedAt: (thinking ? line.reasoning?.message.timestamp : null) ?? begun
  }
}
