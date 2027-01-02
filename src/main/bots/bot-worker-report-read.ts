// The worker reports a chat's owner is waiting on: from workers this chat started for them, never for a
// connector's person, another agent's question or a chat an automation run opened.
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { orchestrationMailNotice } from '../../shared/agent-session/journal/agent-session-message-source'
import type { WorkerReportNote } from '../../shared/bots/bot-worker-report-note'
import { canonicalKnotportSessionId } from '../runtime/orchestration/addressing/session-lineage/canonical-knotport-session-id'
import { isKnotportSessionId } from '../../shared/agent-session/identity/knotport-session-address'
import {
  getOwnerWorkerReport,
  openOwnerWorkerReports,
  workerRequestOf
} from '../runtime/orchestration/db/bot-requests/owner-worker-reports'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { StructuredMailOwnerWaits } from '../runtime/orchestration/mailbox/structured-pointer/structured-mailbox-pointer-host-contract'
import type {
  DispatchContextRow,
  MessageRow
} from '../runtime/orchestration/db/orchestration-records'
import { readMessageSenderDispatch } from '../runtime/orchestration/db/messages/message-sender-dispatch'
import {
  getRemoteDispatch,
  isRemoteDispatchActive
} from '../runtime/orchestration/db/remote-owned/remote-dispatch-records'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import { botOfSession } from './bot-session-tabs'

export type OwnersWorkerReport = WorkerReportNote & {
  dispatchId: string
  /** The file it was written to, when it named one. */
  path?: string
}

export const chatRootOf = (sessionId: string): string =>
  isKnotportSessionId(sessionId) ? canonicalKnotportSessionId(sessionId) : sessionId

const timeOf = (timestamp: string): number => Date.parse(exposeUtcTimestamp(timestamp) ?? timestamp)

const runs = (dispatch: Pick<DispatchContextRow, 'status'>): boolean =>
  dispatch.status === 'pending' || dispatch.status === 'dispatched'

/** What the worker's report says of itself: whether it finished, and the file it wrote it to. */
function reportPayload(message: Pick<MessageRow, 'payload'>): { failed: boolean; path?: string } {
  try {
    const payload: unknown = JSON.parse(message.payload ?? 'null')
    if (typeof payload === 'object' && payload !== null) {
      return {
        failed: 'outcome' in payload && payload.outcome === 'failed',
        ...('reportPath' in payload && typeof payload.reportPath === 'string'
          ? { path: payload.reportPath }
          : {})
      }
    }
  } catch {
    // A report without readable facts is still its words.
  }
  return { failed: false }
}

/** The report a mail carries, when it ends work this chat started for its owner; else null. */
export function ownersWorkerReport(
  db: OrchestrationDb,
  sessionId: string,
  messageId: string
): OwnersWorkerReport | null {
  const message = db.getMessageById(messageId)
  if (!message || (message.type !== 'worker_done' && message.type !== 'escalation')) {
    return null
  }
  const sender = readMessageSenderDispatch(db, messageId)
  const local = sender ? db.getDispatchContextById(sender.dispatchId) : undefined
  const dispatch = local ?? (sender ? getRemoteDispatch(db, sender.dispatchId) : undefined)
  if (
    !sender ||
    !dispatch?.creator_knotport_session_id ||
    chatRootOf(dispatch.creator_knotport_session_id) !== chatRootOf(sessionId) ||
    dispatch.creator_turn_source === 'connector' ||
    local?.for_message_id ||
    // A worker still at it only asks its bot for help.
    (message.type === 'escalation' && (local ? runs(local) : true))
  ) {
    return null
  }
  const { failed, path } = reportPayload(message)
  return {
    messageId,
    dispatchId: sender.dispatchId,
    worker: sender.title ?? message.subject,
    ...(sender.agent ? { agent: sender.agent } : {}),
    ...(path ? { path } : {}),
    outcome: failed || message.type === 'escalation' ? 'couldNotFinish' : 'finished',
    report: [message.subject, message.body]
      .map((part) => part.trim())
      .filter(Boolean)
      .join('\n\n'),
    at: timeOf(message.created_at)
  }
}

/** An automation run opened this chat: nobody waits in it, and its result goes where the run sends it. */
export function openedByAutomationRun(db: OrchestrationDb, sessionId: string): boolean {
  return db.getBotConversationActsFor(chatRootOf(sessionId))?.triggeredBy !== undefined
}

/** Whether mail brings a bot's chat a report its owner is still to hear of: what the backstop follows. */
export function ownerWaitsForReport(
  runtime: Pick<KnotportRuntimeService, 'bots' | 'botSessions'>
): StructuredMailOwnerWaits {
  return (db, { id }, sessionId) =>
    getOwnerWorkerReport(db, id)?.settled_at === null &&
    runtime.bots.enabled() &&
    botOfSession(runtime.bots, sessionId) !== null &&
    runtime.botSessions.ownerOnlyChat(sessionId) &&
    !openedByAutomationRun(db, sessionId) &&
    ownersWorkerReport(db, sessionId, id) !== null
}

/** Whether a worker the same turn started is still at it, or its report is yet to reach its chat: a bot
 *  may hold its answer until all of one request is in. Workers of other requests never hold it, nor
 *  those whose reports are `here` too. */
export function requestStillRuns(
  db: OrchestrationDb,
  dispatchId: string,
  here: ReadonlySet<string> = new Set()
): boolean {
  const others =
    workerRequestOf(db, dispatchId)?.dispatchIds.filter(
      (id) => id !== dispatchId && !here.has(id)
    ) ?? []
  if (others.length === 0) {
    return false
  }
  const reported = openOwnerWorkerReports(db).filter(
    (row) => row.state === 'waiting' && row.silent_at === null
  )
  return others.some((id) => {
    const local = db.getDispatchContextById(id)
    const remote = local ? undefined : getRemoteDispatch(db, id)
    return (
      (local ? runs(local) : remote ? isRemoteDispatchActive(remote) : false) ||
      reported.some((row) => row.dispatch_id === id)
    )
  })
}

/** Whether the mail opening a turn brings a report its owner is to hear of in that turn. */
export function bringsOwnersReport(
  db: OrchestrationDb,
  sessionId: string,
  { from }: Pick<AgentJournalMessageItem, 'from'>
): boolean {
  const brought = (orchestrationMailNotice(from)?.messages ?? []).map(({ messageId }) => messageId)
  const reports = brought.flatMap((messageId) => ownersWorkerReport(db, sessionId, messageId) ?? [])
  const here = new Set(reports.map(({ dispatchId }) => dispatchId))
  return (
    reports.some(
      ({ messageId, dispatchId }) =>
        // One Knotport posted already is no news.
        (getOwnerWorkerReport(db, messageId)?.settled_at ?? null) === null &&
        !requestStillRuns(db, dispatchId, here)
    ) && !openedByAutomationRun(db, sessionId)
  )
}
