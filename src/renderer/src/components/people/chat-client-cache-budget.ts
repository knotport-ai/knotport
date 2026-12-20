// Byte-weighted history LRU accounting for ChatClientStore (24 MiB combined cap).
import {
  extractMessageImageAttachments,
  extractVoiceAttachments
} from '../../../../shared/conversations/chat-attachments'
import type { ConversationId, MessageView } from '../../../../shared/conversations/chat-view'

export const MAX_CACHED_HISTORY_BYTES = 24 * 1024 * 1024
const PER_MESSAGE_OVERHEAD_BYTES = 256

export type HistoryBudgetBucketKind = 'direct' | 'group'
export type HistoryBudgetBucketKey = `${HistoryBudgetBucketKind}:${ConversationId}`

export function estimateMessageMemoryBytes(message: MessageView): number {
  let bytes = PER_MESSAGE_OVERHEAD_BYTES + message.body.length * 2
  const images = extractMessageImageAttachments(message.metadata)
  for (const image of images) {
    bytes += image.dataUrl.length
  }
  const voices = extractVoiceAttachments(message.metadata)
  for (const voice of voices) {
    bytes += voice.dataUrl.length
  }
  return bytes
}

export function estimateCachedHistoryBytes(entry: { messages: readonly MessageView[] }): number {
  let total = 512
  for (const msg of entry.messages) {
    total += estimateMessageMemoryBytes(msg)
  }
  return total
}

export type HistoryBudgetEntry = {
  kind: HistoryBudgetBucketKind
  id: ConversationId
  bytes: number
}

export function createCombinedHistoryByteBudget({
  maxBytes,
  isProtected,
  onEvict
}: {
  maxBytes: number
  isProtected: (id: ConversationId) => boolean
  onEvict: (kind: HistoryBudgetBucketKind, id: ConversationId) => void
}) {
  const entries = new Map<HistoryBudgetBucketKey, HistoryBudgetEntry>()
  let total = 0

  const keyFor = (kind: HistoryBudgetBucketKind, id: ConversationId): HistoryBudgetBucketKey =>
    `${kind}:${id}`

  const remove = (kind: HistoryBudgetBucketKind, id: ConversationId): void => {
    const key = keyFor(kind, id)
    const existing = entries.get(key)
    if (existing !== undefined) {
      total -= existing.bytes
      entries.delete(key)
    }
  }

  const enforce = (): void => {
    if (total <= maxBytes) {
      return
    }
    for (const [key, entry] of entries) {
      if (total <= maxBytes) {
        break
      }
      if (isProtected(entry.id)) {
        continue
      }
      total -= entry.bytes
      entries.delete(key)
      onEvict(entry.kind, entry.id)
    }
  }

  const touch = (kind: HistoryBudgetBucketKind, id: ConversationId, bytes: number): void => {
    remove(kind, id)
    entries.set(keyFor(kind, id), { kind, id, bytes })
    total += bytes
    enforce()
  }

  return {
    touch,
    remove,
    enforce,
    totalBytes: () => total,
    clear: () => {
      entries.clear()
      total = 0
    }
  }
}
