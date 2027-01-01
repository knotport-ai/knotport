// A worker's report its bot never passed on, as a phone reads it in that bot's chat: a message with all
// the chat's row holds of it, so its result, links and file paths are there on every phone that shows
// chats, and a mark when the report itself was longer.
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { visibleBotReplyText } from '../../../shared/bots/bot-visible-text'
import {
  readWorkerReportNote,
  workerReportNoteClientMessageId,
  WORKER_REPORT_NOTE_PRESENTATION
} from '../../../shared/bots/bot-worker-report-note'
import { GATEWAY_THREAD_TEXT_LIMIT } from '../../../shared/gateway/gateway-network-v1'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'

type JournalLine = {
  itemId?: string
  agentId?: string
  shortened?: boolean
  body?: { kind?: string; text?: string; presentation?: string; workerReport?: unknown }
}

/** Null for any line but the one Knotport itself wrote for that report. */
export function gatewayWorkerReport(entry: JournalLine): { text: string; cut?: true } | null {
  const { itemId, agentId, shortened, body } = entry
  const note = readWorkerReportNote(body?.workerReport)
  if (
    !note ||
    typeof body?.text !== 'string' ||
    body.presentation !== WORKER_REPORT_NOTE_PRESENTATION ||
    agentId !== undefined ||
    itemId !== agentJournalSubmissionKey(workerReportNoteClientMessageId(note.messageId))
  ) {
    return null
  }
  const text = visibleBotReplyText(body.text)
  return {
    text: sliceAtCodeUnitLimit(text, GATEWAY_THREAD_TEXT_LIMIT),
    ...(note.cut || shortened || text.length > GATEWAY_THREAD_TEXT_LIMIT
      ? { cut: true as const }
      : {})
  }
}
