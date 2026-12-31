import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import { nativeChatSlotKey } from './native-chat-transcript-slot-selection'

/** Keep the already-drawn key when an older page joins a fold or an update joins two. A fold that took
 *  in others names them too (`mergedFoldKeys`), so one the reader had opened stays open. */
export function retainBotUpdateKeys(
  slots: NativeChatTranscriptSlot[],
  previous: readonly NativeChatTranscriptSlot[]
): void {
  const previousByMember = new Map<string, string>()
  const previousFolds = new Map<
    string,
    Extract<NativeChatTranscriptSlot, { kind: 'message' }> & { botUpdateKey: string }
  >()
  for (const slot of previous) {
    if (slot.kind === 'subagent') {
      // A strip lists a subagent under the key its own row had.
      previousByMember.set(nativeChatSlotKey(slot), nativeChatSlotKey(slot))
      continue
    }
    if (!slot.botUpdateKey) {
      continue
    }
    if (slot.updates) {
      previousFolds.set(slot.botUpdateKey, { ...slot, botUpdateKey: slot.botUpdateKey })
    }
    for (const member of slot.updates ?? [slot.message]) {
      previousByMember.set(member.id, slot.botUpdateKey)
    }
  }
  // Every row's own key, a subagent's too: none is given to another row while its own is drawn.
  const canonical = new Set(slots.map(nativeChatSlotKey))
  const used = new Set<string>()
  const merged = new Map<number, string[]>()
  for (const [index, slot] of slots.entries()) {
    if (slot.kind !== 'message' || !slot.botUpdateKey) {
      continue
    }
    const heldBy = new Set(
      (slot.updates ?? [slot.message]).flatMap(({ id }) => previousByMember.get(id) ?? [])
    )
    const key =
      [...heldBy].find((id) => !used.has(id) && (id === slot.botUpdateKey || !canonical.has(id))) ??
      slot.botUpdateKey
    used.add(key)
    const oldUpdates = previousFolds.get(key)?.updates
    const updates =
      oldUpdates &&
      slot.updates?.length === oldUpdates.length &&
      oldUpdates.every((item, at) => item === slot.updates?.[at])
        ? oldUpdates
        : slot.updates
    if (key !== slot.botUpdateKey || updates !== slot.updates) {
      slots[index] = { ...slot, botUpdateKey: key, updates }
    }
    if (updates) {
      merged.set(
        index,
        [...heldBy].flatMap((id) => {
          const fold = previousFolds.get(id)
          return fold ? [id, ...(fold.mergedFoldKeys ?? [])] : []
        })
      )
    }
  }
  // Settled last: a fold that came apart again gives each part back its own key.
  for (const [index, keys] of merged) {
    const slot = slots[index]!
    const mergedFoldKeys = [...new Set(keys)].filter((key) => !used.has(key))
    if (slot.kind === 'message' && mergedFoldKeys.length > 0) {
      slots[index] = { ...slot, mergedFoldKeys }
    }
  }
}
