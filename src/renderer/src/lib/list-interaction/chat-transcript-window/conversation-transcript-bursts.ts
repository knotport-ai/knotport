// Finds the short messages a transcript draws together.
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import {
  burstIneligibleReason,
  projectBurstGroups
} from '../../../../../shared/conversations/burst-group'

/** The messages of each burst under its first one's ID. A short message on its own is a burst of one,
 *  so its row stays mounted when another follows. */
export function collectTranscriptBursts(
  messages: readonly MessageView[],
  isSystemMessage: (message: MessageView) => boolean
): Map<string, readonly MessageView[]> {
  const bursts = new Map<string, readonly MessageView[]>()
  let run: MessageView[] = []
  const flush = (): void => {
    for (const item of projectBurstGroups(run)) {
      const parts = item.kind === 'burst' ? item.burst.parts : [item.message]
      if (burstIneligibleReason(parts[0]!) === null) {
        bursts.set(parts[0]!.clientId, parts)
      }
    }
    run = []
  }
  for (const message of messages) {
    if (isSystemMessage(message) || message.deletedAt) {
      flush()
    } else {
      run.push(message)
    }
  }
  flush()
  return bursts
}
