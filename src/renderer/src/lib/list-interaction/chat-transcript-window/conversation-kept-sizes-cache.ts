// Bounded per-conversation LRU cache for measured virtualizer row sizes.
import type { VirtualItem } from '@tanstack/react-virtual'

export const MAX_KEPT_CONVERSATION_KEYS = 16
export const MAX_KEPT_ROWS_PER_CONVERSATION = 4_000

export type KeptConversationRowSizes = {
  width: number | undefined
  rows: VirtualItem[]
}

const keptByConversationKey = new Map<string, KeptConversationRowSizes>()

export function readKeptConversationRowSizes(
  conversationKey: string
): KeptConversationRowSizes | undefined {
  const entry = keptByConversationKey.get(conversationKey)
  if (!entry) {
    return undefined
  }
  keptByConversationKey.delete(conversationKey)
  keptByConversationKey.set(conversationKey, entry)
  return entry
}

export function writeKeptConversationRowSizes(
  conversationKey: string,
  entry: KeptConversationRowSizes | undefined
): void {
  keptByConversationKey.delete(conversationKey)
  if (!entry || entry.rows.length === 0) {
    return
  }
  const boundedRows =
    entry.rows.length > MAX_KEPT_ROWS_PER_CONVERSATION
      ? entry.rows.slice(-MAX_KEPT_ROWS_PER_CONVERSATION)
      : entry.rows.slice()
  keptByConversationKey.set(conversationKey, {
    width: entry.width,
    rows: boundedRows
  })
  while (keptByConversationKey.size > MAX_KEPT_CONVERSATION_KEYS) {
    const oldest = keptByConversationKey.keys().next().value
    if (oldest === undefined) {
      break
    }
    keptByConversationKey.delete(oldest)
  }
}

export function clearKeptConversationRowSizesForTest(): void {
  keptByConversationKey.clear()
}
