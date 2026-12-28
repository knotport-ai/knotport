import type { NativeChatLiveLine } from '../row-content/native-chat-live-line'
import {
  describeNativeChatActiveTurnLabel,
  type NativeChatActiveTurnLabel
} from './native-chat-turn-status'

/** What the turn waits on a person for. */
export type NativeChatAwaitedPrompt = 'approval' | 'question'

/** What the live line at the foot of a turn says: a wait or a stop in its own words, else `working`.
 *  The steps above it name what the agent does, so the line never repeats a tool or a thought. */
export type NativeChatFootLabel =
  | Extract<NativeChatActiveTurnLabel, { source: 'retry' | 'waiting' | 'compacting' }>
  | { source: 'awaiting'; prompt: NativeChatAwaitedPrompt }
  | { source: 'stopping' }
  | { source: 'working' }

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
      return { source: 'working' }
    case 'status':
      return { source: label.key === 'stopping' ? 'stopping' : 'working' }
  }
}
