// One order for chat transcripts everywhere: server rows by sequence, and rows the server has not
// sequenced yet (queued, sending, failed) at their send time among them instead of after all of them.

type OrderableMessage = {
  serverSeq?: number | null
  archivedSequence?: number
  createdAt: string
}

function sendTimeMs(message: OrderableMessage): number {
  const ms = Date.parse(message.createdAt)
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY
}

/**
 * Merges `unsent` (in local send order) into `sequenced` (in server order) by send time. A server row
 * sent at the same millisecond stays first; an unsent row without a readable time goes last.
 */
export function interleaveUnsentBySendTime<T extends OrderableMessage>(
  sequenced: readonly T[],
  unsent: readonly T[]
): T[] {
  if (unsent.length === 0) {
    return [...sequenced]
  }
  if (sequenced.length === 0) {
    return [...unsent]
  }
  const merged: T[] = []
  let i = 0
  let j = 0
  while (i < sequenced.length && j < unsent.length) {
    if (sendTimeMs(unsent[j]!) < sendTimeMs(sequenced[i]!)) {
      merged.push(unsent[j]!)
      j += 1
    } else {
      merged.push(sequenced[i]!)
      i += 1
    }
  }
  while (i < sequenced.length) {
    merged.push(sequenced[i]!)
    i += 1
  }
  while (j < unsent.length) {
    merged.push(unsent[j]!)
    j += 1
  }
  return merged
}

function compareSendTime(a: OrderableMessage, b: OrderableMessage): number {
  const delta = sendTimeMs(a) - sendTimeMs(b)
  return Number.isNaN(delta) ? 0 : delta
}

/** Where a message stands in its chat for good, or null while it is unsent. Negative places belong to an
 *  older chat with the same person. */
export function messagePlace(message: Omit<OrderableMessage, 'createdAt'>): number | null {
  return message.serverSeq ?? message.archivedSequence ?? null
}

/**
 * Orders any mix of transcript rows: sequenced rows by place, unsent rows by send time, and the
 * unsent rows placed among the sequenced ones by send time. Returns `messages` itself when it is
 * already in that order, so memoized consumers keep their identity.
 */
export function orderTranscriptMessages<T extends OrderableMessage>(
  messages: readonly T[]
): readonly T[] {
  if (messages.length <= 1) {
    return messages
  }
  const sequenced: T[] = []
  const unsent: T[] = []
  for (const message of messages) {
    ;(messagePlace(message) === null ? unsent : sequenced).push(message)
  }
  sequenced.sort((a, b) => messagePlace(a)! - messagePlace(b)! || compareSendTime(a, b))
  unsent.sort(compareSendTime)
  const ordered = interleaveUnsentBySendTime(sequenced, unsent)
  return ordered.every((message, index) => message === messages[index]) ? messages : ordered
}
