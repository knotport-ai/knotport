import {
  type JournalReasoningLifecycle,
  withJournalReasoningLifecycle
} from '../../../native-chat/agent-session-journal/item-lifecycle/journal-reasoning-row'
import type { codexJournalItem } from '../items/codex-structured-item-translation'

export function withCodexItemLifecycle(
  item: ReturnType<typeof codexJournalItem>,
  state: JournalReasoningLifecycle
): ReturnType<typeof codexJournalItem> {
  if (!item.body) {
    return item
  }
  const body = withJournalReasoningLifecycle(item.body, state)
  // A completed call's row keeps its start as the time it was seen, so its end is said here.
  return {
    ...item,
    body:
      state.completedAt !== undefined && (body.kind === 'tool-call' || body.kind === 'diff')
        ? { ...body, completedAt: state.completedAt }
        : body
  }
}
