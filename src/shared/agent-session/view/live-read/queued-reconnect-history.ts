import { isQueuedAgentJournalSubmission } from '../../requests/agent-session-queued-submission'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../journal/agent-session-journal-item-key'
import { readAgentSessionFailureFact } from '../../failures/agent-session-failure'
import type { AgentSessionHistoryPage } from '../../agent-session-wire'
import type { StructuredAgentSessionState } from './structured-agent-session-reducer'
import { mergeSubmissions } from '../structured-agent-session-item-retention'

/** Each failed delivery gets a fresh user row. The same waiting card owns its words,
 * so these ledger-only rows must not displace actual messages at the live trim limit. */
export function reconnectRows(
  submissions: readonly AgentJournalSubmission[]
): Set<string> | undefined {
  let ids: Set<string> | undefined
  for (const submission of submissions) {
    if (
      !submission.queuedMessageId ||
      submission.dispatchState !== 'rejected' ||
      submission.answeredInTurn
    ) {
      continue
    }
    const failure = readAgentSessionFailureFact(submission.rejection)
    if (failure?.kind === 'brokerReconnect' && failure.neverReachedAgent) {
      ids ??= new Set()
      ids.add(agentJournalSubmissionKey(submission.clientMessageId))
    }
  }
  return ids
}

/** A read can catch the next attempt between admission and rejection. Preserve it,
 * but keep looking for the conversation behind these transient rows. */
export function pendingReconnectTail(
  page: AgentSessionHistoryPage
): AgentJournalRenderItem[] | null {
  const hidden = reconnectRows(page.submissions)
  if (!hidden) {
    return null
  }
  const remaining = page.items.filter((row) => !hidden.has(row.itemId))
  if (remaining.length === page.items.length) {
    return null
  }
  if (!remaining.length) {
    return []
  }
  const returned = new Set(
    page.submissions
      .filter((send) => hidden.has(agentJournalSubmissionKey(send.clientMessageId)))
      .map((send) => send.queuedMessageId)
  )
  const pending = new Set(
    page.submissions
      .filter(
        (send) =>
          send.queuedMessageId &&
          returned.has(send.queuedMessageId) &&
          isQueuedAgentJournalSubmission(send)
      )
      .map((send) => agentJournalSubmissionKey(send.clientMessageId))
  )
  return remaining.every((row) => pending.has(row.itemId)) ? remaining : null
}

/** A resumed tail consisting entirely of failed retries can overlap the loaded
 * conversation. Keep that prefix only when there is no missing history or reset. */
export function reconnectSnapshot(
  state: StructuredAgentSessionState,
  page: AgentSessionHistoryPage
): AgentSessionHistoryPage {
  if (
    !page.hasOlder ||
    !state.cursor ||
    state.epoch !== page.epoch ||
    page.removedItemIds.length ||
    !page.window.oldest ||
    page.window.oldest.sequence > state.cursor.sequence + 1
  ) {
    return page
  }
  const pending = pendingReconnectTail(page)
  if (!pending) {
    return page
  }
  const oldest = page.window.oldest.sequence
  const replaced = new Set(page.items.map((row) => row.itemId))
  const items = state.items.filter((row) => row.sequence < oldest && !replaced.has(row.itemId))
  if (!items.length) {
    return page
  }
  items.push(...pending)
  return {
    ...page,
    items,
    hasOlder: state.hasOlder,
    submissions: mergeSubmissions(state.submissions, page.submissions, items)
  }
}
