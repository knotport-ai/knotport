import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type { ListeningRow } from './listening-store'

type Placement = { id: string; timestamp: number }

// The journal and private suggestions have independent clocks. Keep only display
// positions between reads, so streaming revisions update in place without retaining text.
export function listeningTimeline(
  previous: Placement[],
  native: readonly NativeChatMessage[],
  suggestions: readonly ListeningRow[]
): { messages: NativeChatMessage[]; timeline: Placement[] } {
  const available = new Map(native.map((message) => [message.id, message]))
  for (const { message } of suggestions) {
    available.set(message.id, message)
  }
  const messages: NativeChatMessage[] = []
  const placements: Placement[] = []
  function append(message: NativeChatMessage, time: number | null): void {
    const timestamp = Math.max(placements.at(-1)?.timestamp ?? 0, time ?? 0)
    placements.push({ id: message.id, timestamp })
    messages.push(timestamp === message.timestamp ? message : { ...message, timestamp })
    available.delete(message.id)
  }
  // A paged-in prefix of the journal is older history, never a new turn.
  const first = previous.find(({ id }) => available.get(id)?.journalPosition)
  const boundary = first ? native.findIndex(({ id }) => id === first.id) : -1
  if (boundary > 0) {
    const oldest = native[boundary]!.journalPosition!
    for (const message of native.slice(0, boundary)) {
      if (message.journalPosition && message.journalPosition.sequence < oldest.sequence) {
        append(message, message.timestamp)
      }
    }
  }
  for (const { id, timestamp } of previous) {
    const message = available.get(id)
    if (message) {
      append(message, timestamp)
    } else {
      // Retain positions alone for evicted pages. Rehydration must not move
      // an older native turn behind a newer private response.
      placements.push({ id, timestamp })
    }
  }
  // New native turns precede private replies committed during the same render.
  for (const message of available.values()) {
    append(message, message.timestamp)
  }
  const unchanged =
    placements.length === previous.length &&
    placements.every(
      ({ id, timestamp }, index) =>
        previous[index]?.id === id && previous[index]?.timestamp === timestamp
    )
  return { messages, timeline: unchanged ? previous : placements }
}
