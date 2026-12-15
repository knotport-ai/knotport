import { formatKnotportSessionAddress } from '../../../../../shared/agent-session/identity/knotport-session-address'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { botOfSession } from '../../../../bots/bot-session-tabs'
import { isGroupTriggeredDispatch } from '../../../../bots/team-share/chat-tab-person'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { structuredAgentSessionConversationFence } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-provider-child'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { isSessionTainted } from '../../../../security/taint-policy'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import type { OrchestrationDb } from '../../db/orchestration-db'
import { readMessageSenderDispatch } from '../../db/messages/message-sender-dispatch'
import { sessionMailTaker } from '../../db/messages/mail-taker'
import {
  completionReportDispatchId,
  currentCompletionReportDispatchId
} from './report-follow-up-action'

function historicalRecipient(sessionId: string): string {
  return `retired-chat-report:${sessionId}`
}

/** A report can reach an archived original chat without binding that chat to its old Run. */
function retiredChatReport(db: OrchestrationDb, messageId: string, sessionId: string) {
  const message = db.getMessageById(messageId)
  if (!message || message.read || message.delivered_at || message.type !== 'worker_done') {
    return null
  }
  const reserved =
    message.to_handle === historicalRecipient(sessionId) &&
    message.delivery_contract === 'audit_only'
  if (!reserved && message.to_handle !== `run:${message.run_id}`) {
    return null
  }
  const run = db.getRunRaw(message.run_id)
  if (
    !run ||
    run.legacy ||
    run.consumer_generation < 2 ||
    (!reserved &&
      (run.coordinator_handle ||
        run.coordinator_pane_key ||
        run.coordinator_knotport_session_id ||
        db.hasOutstandingRunDelivery(run.id) ||
        db.getStructuredMailSend(message.to_handle, message.id)))
  ) {
    return null
  }
  const dispatchId = reserved
    ? completionReportDispatchId(db, message)
    : currentCompletionReportDispatchId(db, message)
  const sender = readMessageSenderDispatch(db, messageId)
  if (!dispatchId || sender?.dispatchId !== dispatchId) {
    return null
  }
  const dispatch = db.getDispatchContextById(dispatchId)
  if (
    !dispatch ||
    dispatch.run_id !== run.id ||
    dispatch.creator_dispatch_id ||
    dispatch.creator_knotport_session_id !== sessionId ||
    dispatch.creator_turn_source ||
    dispatch.starter_person !== 'owner' ||
    dispatch.task_id !== sender.taskId ||
    dispatch.termination_reason ||
    isGroupTriggeredDispatch(db, dispatch) ||
    db.isWorkerStopRequested(dispatch.id)
  ) {
    return null
  }
  const task = db.getTask(dispatch.task_id)
  try {
    const result = JSON.parse(task?.result ?? 'null')
    if (!result || result.provenance !== 'worker_report' || result.messageId !== message.id) {
      return null
    }
  } catch {
    return null
  }
  const oldCoordinator = db.db
    .prepare('SELECT 1 FROM run_coordinator_handles WHERE run_id = ? AND terminal_handle = ?')
    .get(run.id, formatKnotportSessionAddress(dispatch.creator_knotport_session_id))
  return oldCoordinator ? { message, generation: run.consumer_generation, reserved } : null
}

/** Recover one historical report as a journal status, with no new provider turn or Run authority. */
export async function deliverRetiredChatWorkerResult(
  runtime: Pick<KnotportRuntimeService, 'bots'>,
  db: OrchestrationDb,
  sessionId: string,
  messageId: string
): Promise<boolean> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return false
  }
  const eligible = () => {
    const report = retiredChatReport(db, messageId, sessionId)
    const record = host.deps.store.getRecord(sessionId)
    const bot = botOfSession(runtime.bots, sessionId, host)
    const audience = db.getBotConversationActsFor(sessionId)
    if (
      !report ||
      !record ||
      record.location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
      record.location.wslDistro != null ||
      !bot ||
      bot.hostId !== LOCAL_EXECUTION_HOST_ID ||
      bot.remoteBot ||
      bot.shareViewer ||
      isSessionTainted(sessionId) ||
      audience?.triggeredBy ||
      audience?.listHolder ||
      audience?.actsFor.length !== 1 ||
      audience.actsFor[0]?.kind !== 'owner'
    ) {
      return null
    }
    return report
  }
  const before = eligible()
  if (!before) {
    return false
  }
  const { journal } = await host.conversation(sessionId)
  return host.serialize(sessionId, async () => {
    const current = getStructuredAgentSessionHost() === host ? eligible() : null
    if (!current || current.generation !== before.generation) {
      return false
    }
    const { message } = current
    // Claim the settled report before crossing to the journal. A later Run rebind cannot take it.
    // The private address also keeps a failed append recoverable in the original chat.
    if (!current.reserved) {
      const changed = db.db
        .prepare(`
        UPDATE messages SET to_handle = ?, delivery_contract = 'audit_only'
        WHERE id = ? AND to_handle = ? AND read = 0 AND delivered_at IS NULL
          AND EXISTS (
            SELECT 1 FROM runs WHERE id = messages.run_id AND consumer_generation = ?
              AND coordinator_handle IS NULL AND coordinator_pane_key IS NULL
              AND coordinator_knotport_session_id IS NULL
          )
      `)
        .run(historicalRecipient(sessionId), message.id, message.to_handle, current.generation)
      if (Number(changed.changes) !== 1) {
        return false
      }
    }
    await journal.appendItem(
      { provider: 'knotport', clientMessageId: `retired-worker-report:${message.id}` },
      { kind: 'status', text: [message.subject, message.body].filter(Boolean).join('\n\n') },
      {
        fence: structuredAgentSessionConversationFence(host.deps.store, sessionId),
        turnScope: AGENT_JOURNAL_THREAD_SCOPE
      }
    )
    if (eligible()?.reserved) {
      db.markAsReadAndDelivered([messageId], sessionMailTaker(sessionId))
    }
    return true
  })
}

/** Claim only unread completions of this exact creator's Dispatches, including after a restart. */
export async function redriveRetiredChatWorkerResults(
  runtime: Pick<KnotportRuntimeService, 'bots'>,
  db: OrchestrationDb,
  sessionId: string
): Promise<void> {
  const rows = db.db
    .prepare(`
    SELECT messages.id
    FROM dispatch_contexts AS dispatch
    JOIN unread_worker_report_dispatches AS report ON report.dispatch_id = dispatch.id
    JOIN messages ON messages.id = report.message_id
    JOIN runs ON runs.id = messages.run_id
    WHERE dispatch.creator_knotport_session_id = ?
      AND runs.coordinator_handle IS NULL AND runs.coordinator_pane_key IS NULL
      AND runs.coordinator_knotport_session_id IS NULL
      AND messages.type = 'worker_done' AND messages.read = 0 AND messages.delivered_at IS NULL
    UNION ALL
    SELECT id FROM messages
    WHERE to_handle = ? AND delivery_contract = 'audit_only'
      AND type = 'worker_done' AND read = 0 AND delivered_at IS NULL
  `)
    .all(sessionId, historicalRecipient(sessionId))
  for (const { id } of rows) {
    if (typeof id === 'string') {
      await deliverRetiredChatWorkerResult(runtime, db, sessionId, id)
    }
  }
}
