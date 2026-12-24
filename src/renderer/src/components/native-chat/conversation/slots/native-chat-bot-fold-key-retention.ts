import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { botUpdateMemberIds } from './native-chat-bot-chat-folds'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'

/** Keep the already-drawn key when an older page joins a fold or an event merge replaces its lead. */
export function retainBotUpdateKeys(
  slots: NativeChatTranscriptSlot[],
  previous: readonly NativeChatTranscriptSlot[]
): void {
  const previousByMember = new Map<string, string>()
  const previousFolds = new Map<string, readonly NativeChatMessage[]>()
  for (const slot of previous) {
    if (slot.kind !== 'message' || !slot.botUpdateKey) {
      continue
    }
    if (slot.updates) {
      previousFolds.set(slot.botUpdateKey, slot.updates)
    }
    for (const member of slot.updates ?? [slot.message]) {
      for (const id of botUpdateMemberIds(member)) {
        previousByMember.set(id, slot.botUpdateKey)
      }
    }
  }
  const canonical = new Set(
    slots.flatMap((slot) => (slot.kind === 'message' ? [slot.botUpdateKey ?? slot.message.id] : []))
  )
  const used = new Set<string>()
  for (const [index, slot] of slots.entries()) {
    if (slot.kind !== 'message' || !slot.botUpdateKey) {
      continue
    }
    const key =
      (slot.updates ?? [slot.message])
        .flatMap(botUpdateMemberIds)
        .map((id) => previousByMember.get(id))
        .find(
          (id) =>
            id !== undefined && !used.has(id) && (id === slot.botUpdateKey || !canonical.has(id))
        ) ?? slot.botUpdateKey
    used.add(key)
    const oldUpdates = previousFolds.get(key)
    const updates =
      oldUpdates &&
      slot.updates?.length === oldUpdates.length &&
      oldUpdates.every((item, at) => item === slot.updates?.[at])
        ? oldUpdates
        : slot.updates
    if (key !== slot.botUpdateKey || updates !== slot.updates) {
      slots[index] = { ...slot, botUpdateKey: key, updates }
    }
  }
}
