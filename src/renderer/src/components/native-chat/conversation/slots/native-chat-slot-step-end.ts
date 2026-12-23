import { isToolCallBlock } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slot-types'

/** When the newest step a live turn's row prints ended; null for any other row, words included. */
export function nativeChatSlotStepEndedAt(slot: NativeChatTranscriptSlot): number | null {
  if (slot.kind !== 'message' || !slot.activeTurnIsWorking || !slot.drawsMessage || slot.receipt) {
    return null
  }
  let newest: number | null = null
  for (const message of slot.workRun ?? [slot.message]) {
    const thought = message.role === 'reasoning'
    if (!thought && !message.blocks.every((block) => block.type.startsWith('tool-'))) {
      return null
    }
    const ends = [
      thought ? message.completedAt : undefined,
      ...message.blocks.map((block) => (isToolCallBlock(block) ? block.completedAt : undefined))
    ]
    for (const end of ends) {
      if (end !== undefined && (newest === null || end > newest)) {
        newest = end
      }
    }
  }
  return newest
}
