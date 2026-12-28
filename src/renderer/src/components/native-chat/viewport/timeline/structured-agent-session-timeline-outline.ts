// Use outline entries only before the authoritative loaded suffix; gaps in sequence coverage make the outline stale and require loaded-only rail entries.

import type { AgentSessionConversationOutline } from '../../../../../../shared/agent-session/view/messages/agent-session-conversation-outline'
import type { NativeChatTimelineOutlineEntry } from './native-chat-timeline-items'

export type StructuredTimelineOutlineWindow = {
  epoch: string | null
  /** Sequence of the oldest loaded journal item; null when nothing is loaded. */
  oldestLoadedSequence: number | null
  hasOlder: boolean
  /** The latest `/clear` divider's sequence, 0 for none: nothing before it is listed. */
  contextFloor: number
}

export type StructuredTimelineOutlineView =
  /** Everything is loaded, or nothing is: the loaded rail is already the whole thread. */
  | { kind: 'complete' }
  /** An older host's outline may list agent-written inputs, so the rail keeps to loaded messages. */
  | { kind: 'unattributed' }
  | { kind: 'fresh'; entries: readonly NativeChatTimelineOutlineEntry[] }
  | { kind: 'stale' }

const COMPLETE: StructuredTimelineOutlineView = { kind: 'complete' }
const STALE: StructuredTimelineOutlineView = { kind: 'stale' }
const UNATTRIBUTED: StructuredTimelineOutlineView = { kind: 'unattributed' }

const views = new WeakMap<
  AgentSessionConversationOutline,
  { edge: number; floor: number; count: number; view: StructuredTimelineOutlineView }
>()

export function selectStructuredTimelineOutline(
  outline: AgentSessionConversationOutline | null,
  window: StructuredTimelineOutlineWindow
): StructuredTimelineOutlineView {
  const { epoch, oldestLoadedSequence, hasOlder, contextFloor } = window
  if (!hasOlder || epoch === null || oldestLoadedSequence === null) {
    return COMPLETE
  }
  if (!outline || outline.cursor.epoch !== epoch) {
    return STALE
  }
  // Before coverage: refetching an older host's outline as the window moves would only return another unusable one.
  if (outline.humanMessagesOnly !== true) {
    return UNATTRIBUTED
  }
  if (outline.cursor.sequence < oldestLoadedSequence - 1) {
    return STALE
  }
  // Reuse view identity until covered entries change; streaming often moves the edge without crossing a prompt.
  const prior = views.get(outline)
  const cached = prior?.floor === contextFloor ? prior : undefined
  if (cached?.edge === oldestLoadedSequence) {
    return cached.view
  }
  const listed = (entry: { sequence: number }) =>
    entry.sequence > contextFloor && entry.sequence < oldestLoadedSequence
  let count = 0
  for (const entry of outline.entries) {
    if (listed(entry)) {
      count += 1
    }
  }
  // "Older than the edge" only grows or shrinks with it, so an equal count is the same set.
  const view: StructuredTimelineOutlineView =
    cached?.count === count
      ? cached.view
      : {
          kind: 'fresh',
          entries: outline.entries.filter(listed).map((entry) => ({
            id: entry.itemId,
            text: entry.preview,
            hasImages: entry.imageCount > 0,
            reply: entry.reply,
            turnKey: entry.turnKey,
            humanRequest: entry.humanRequest
          }))
        }
  views.set(outline, { edge: oldestLoadedSequence, floor: contextFloor, count, view })
  return view
}
