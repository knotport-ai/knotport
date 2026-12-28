import { isToolCallBlock } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slot-types'

/** When the newest step a live turn's work row draws began or ended; null for any other row, words
 *  included. */
export function nativeChatSlotLatestStepAt(slot: NativeChatTranscriptSlot): number | null {
  if (slot.kind !== 'message' || !slot.activeTurnIsWorking || !slot.drawsMessage || slot.receipt) {
    return null
  }
  let newest: number | null = null
  for (const message of slot.workRun ?? [slot.message]) {
    const thought = message.role === 'reasoning'
    if (!thought && !message.blocks.every((block) => block.type.startsWith('tool-'))) {
      return null
    }
    const times = thought
      ? [message.timestamp, message.completedAt]
      : message.blocks.flatMap((block) =>
          isToolCallBlock(block) ? [block.startedAt, block.completedAt] : []
        )
    for (const time of times) {
      if (time != null && (newest === null || time > newest)) {
        newest = time
      }
    }
  }
  return newest
}
