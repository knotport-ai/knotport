import type { NativeChatLiveLine } from '../row-content/native-chat-live-line'
import type { NativeChatLiveReasoning } from '../row-content/native-chat-reasoning-row'
import {
  describeNativeChatActiveTurnLabel,
  type NativeChatActiveTurnLabel
} from './native-chat-turn-status'

/** What the turn waits on a person for. */
export type NativeChatAwaitedPrompt = 'approval' | 'question'

/** What the live line at the foot of a turn says: a wait or a stop in its own words, that the agent is
 *  thinking, else `working`. The steps above it name what the agent does, so the line never repeats a
 *  tool; a thought has no row above until it ends, so the line stands for it. */
export type NativeChatFootLabel =
  | Extract<NativeChatActiveTurnLabel, { source: 'retry' | 'waiting' | 'compacting' }>
  | { source: 'awaiting'; prompt: NativeChatAwaitedPrompt }
  | { source: 'stopping' }
  | { source: 'thinking' }
  | { source: 'working' }

/** The open thought the line stands for, whose own row draws nothing meanwhile; null when the line says
 *  something else, so the thought is never without a place. */
export function nativeChatFootThought(input: {
  line: NativeChatLiveLine | null
  awaiting: NativeChatAwaitedPrompt | null
}): NativeChatLiveReasoning | null {
  return describeNativeChatTurnFoot(input).source === 'thinking'
    ? (input.line?.reasoning ?? null)
    : null
}

export function describeNativeChatTurnFoot({
  line,
  awaiting
}: {
  line: NativeChatLiveLine | null
  awaiting: NativeChatAwaitedPrompt | null
}): NativeChatFootLabel {
  if (awaiting) {
    return { source: 'awaiting', prompt: awaiting }
  }
  const label = describeNativeChatActiveTurnLabel(line ?? { thinking: false, activityText: null })
  switch (label.source) {
    case 'retry':
    case 'waiting':
    case 'compacting':
      return label
    case 'activity':
    case 'status':
      return label.source === 'status' && label.key === 'stopping'
        ? { source: 'stopping' }
        : { source: line?.thinking ? 'thinking' : 'working' }
  }
}
