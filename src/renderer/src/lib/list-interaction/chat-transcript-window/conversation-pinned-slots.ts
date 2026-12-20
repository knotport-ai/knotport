// Shared pinned-slot collector for virtualized conversation transcripts (jump, Find, edit, quote, runs).
import type { ConversationTranscriptSlot } from './conversation-transcript-slots'

const FIND_HYSTERESIS_SLOTS = 6

export type ConversationTranscriptControl = {
  revealMessage: (
    messageId: string,
    options?: { align?: 'start' | 'center' | 'end'; highlight?: boolean }
  ) => void
  scrollToEnd: (behavior?: 'auto' | 'smooth') => void
  isVirtualized: () => boolean
}

export function collectConversationPinnedSlotIndexes({
  slots,
  slotIndexByMessageId,
  highlightedMessageId,
  activeFindMessageId,
  quotedMessageId,
  editingMessageId
}: {
  slots: readonly ConversationTranscriptSlot[]
  slotIndexByMessageId: ReadonlyMap<string, number>
  highlightedMessageId?: string | null
  activeFindMessageId?: string | null
  quotedMessageId?: string | null
  editingMessageId?: string | null
}): number[] {
  const pinned: number[] = []
  const addId = (id: string | null | undefined): void => {
    if (!id) {
      return
    }
    const idx = slotIndexByMessageId.get(id)
    if (idx !== undefined) {
      pinned.push(idx)
    }
  }

  addId(highlightedMessageId)
  addId(quotedMessageId)
  addId(editingMessageId)

  if (activeFindMessageId) {
    const idx = slotIndexByMessageId.get(activeFindMessageId)
    if (idx !== undefined) {
      const start = Math.max(0, idx - FIND_HYSTERESIS_SLOTS)
      const end = Math.min(slots.length - 1, idx + FIND_HYSTERESIS_SLOTS)
      for (let i = start; i <= end; i += 1) {
        pinned.push(i)
      }
    }
  }

  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!
    if (slot.kind === 'anchored-runs' || slot.kind === 'bottom-runs') {
      pinned.push(i)
    }
  }

  return pinned
}
