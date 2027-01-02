// The two ways a worker's report nobody told the owner of still reaches them: its bot is asked once more,
// or Knotport posts the report in the chat. Each moves the report's own row, so neither happens twice.
import { randomUUID } from 'node:crypto'
import { chatPaneKey } from '../../shared/agent-session/view/chat-pane-address'
import type { Bot } from '../../shared/bot-types'
import { BOT_QUIET_MARKER } from '../../shared/bot-quiet-result'
import { BOT_ITEM_MAIL_SENDER } from '../../shared/bots/bot-item-mail-sender'
import { BOT_ITEM_MAIL_ID_PREFIX } from '../../shared/bots/bot-item-note-runs'
import { normalizeBotItemOwner } from '../../shared/bots/bot-item-owner'
import { botReportToldCommand } from '../../shared/bots/bot-report-told-hint'
import {
  workerReportNoteBody,
  workerReportNoteClientMessageId
} from '../../shared/bots/bot-worker-report-note'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  isOwnerReportAskOpen,
  moveOwnerWorkerReport,
  type OwnerWorkerReportRow
} from '../runtime/orchestration/db/bot-requests/owner-worker-reports'
import { runLifecycleWriteTransaction } from '../runtime/orchestration/db/lifecycle-write-transaction-runner'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { writeOnceInChat } from './bot-chat-status-line'
import { runtimeBotOwnerNotice } from './bot-could-not-finish'
import { botOwnerNoticeText } from './bot-owner-notice-copy'
import type { OwnersWorkerReport } from './bot-worker-report-read'

/** The ids of the one ask for reports nobody told the owner of. */
export const BOT_REPORT_ASK_MAIL_PREFIX = `${BOT_ITEM_MAIL_ID_PREFIX}report_`
/** An ask no turn answered by then is given up: Knotport posts the report. */
export const BOT_REPORT_ASK_WAIT_MS = 10 * 60_000
const POST_RETRY_MS = 60_000
const POST_RETRY_MAX_MS = 60 * 60_000

export type ReportDeliveryRuntime = Pick<
  KnotportRuntimeService,
  | 'getOrchestrationDb'
  | 'notifyMessageArrived'
  | 'isWorkspaceNotificationMuted'
  | 'dispatchOwnerNotice'
  | 'requireStore'
>
/** The chat a report belongs in now, and its bot. */
export type ReportChat = { sessionId: string; bot: Bot }
export type OpenReport = { row: OwnerWorkerReportRow; report: OwnersWorkerReport }

/** Asks for these reports in one mail with an id of its own; false when none was still waiting. */
export function askForReports(
  runtime: ReportDeliveryRuntime,
  { sessionId, bot }: ReportChat,
  reports: readonly OpenReport[]
): boolean {
  const db = runtime.getOrchestrationDb()
  const now = Date.now()
  const id = `${BOT_REPORT_ASK_MAIL_PREFIX}${randomUUID().replaceAll('-', '').slice(0, 20)}`
  const to = `knotport_session_id:${sessionId}`
  const itemOwner = normalizeBotItemOwner(bot.id, bot.name)
  const asked = runLifecycleWriteTransaction(db.db, 'owner_report_ask', () => {
    const moved = reports.filter(({ row }) =>
      moveOwnerWorkerReport(db, row, {
        state: 'asked',
        askId: id,
        silentAt: now,
        dueAt: now + BOT_REPORT_ASK_WAIT_MS
      })
    )
    if (moved.length > 0) {
      db.insertMessage({
        id,
        from: BOT_ITEM_MAIL_SENDER,
        to,
        type: 'status',
        subject: 'Your owner has not heard how this work ended',
        body: botReportAsk(moved.map(({ report }) => report)),
        payload: JSON.stringify({
          botItems: [],
          workerReports: moved.map(({ row }) => row.message_id),
          ...(itemOwner ? { itemOwner } : {})
        }),
        knotportAuthored: 'item-mail'
      })
    }
    return moved.length > 0
  })
  if (asked) {
    runtime.notifyMessageArrived(to, 'status')
  }
  return asked
}

export function botReportAsk(
  reports: readonly Pick<OwnersWorkerReport, 'worker' | 'messageId'>[]
): string {
  const names = reports
    .map(({ worker, messageId }) => `${JSON.stringify(worker)} (report ${messageId})`)
    .join(', ')
  const ids = reports.map(({ messageId }) => messageId).join(' ')
  return `Your owner asked for this work and is waiting in this chat: ${names}. Each report reached you, and nothing shows that you told them of it. First run \`${botReportToldCommand(ids)}\`, with only the reports your reply will tell. Then tell them now, from what you already have: the result, what is left, and any link or file path. If the request goes on, one line on where it stands is enough. If an earlier reply of yours already told them, run the command and reply ${BOT_QUIET_MARKER}. Start nothing for this. Any report you leave out, Knotport posts here in the worker's own words.`
}

/** Settles or moves on a report, and takes back an ask no turn needs any more. */
export function moveReport(
  db: OrchestrationDb,
  row: OwnerWorkerReportRow,
  move: Parameters<typeof moveOwnerWorkerReport>[2]
): boolean {
  return runLifecycleWriteTransaction(db.db, 'owner_report_move', () => {
    const moved = moveOwnerWorkerReport(db, row, move)
    const { ask_id: ask } = row
    if (moved && ask && !isOwnerReportAskOpen(db, ask) && db.getMessageById(ask)?.read === 0) {
      db.markAsRead([ask], { kind: 'dropped', why: 'its reports reached their owner' })
    }
    return moved
  })
}

/** Posts one report, once: from here on it is Knotport's to deliver, whatever its bot says. The owner is
 *  told of it only once the chat holds it; a write the chat didn't take is tried again later. */
export async function postReport(
  runtime: ReportDeliveryRuntime,
  { sessionId, bot }: ReportChat,
  { row, report }: OpenReport
): Promise<boolean> {
  const db = runtime.getOrchestrationDb()
  if (row.state !== 'posting' && !moveReport(db, row, { state: 'posting' })) {
    return false
  }
  const posting = { ...row, state: 'posting' as const }
  const { dispatchId: _dispatch, ...note } = report
  const written = await writeOnceInChat(
    sessionId,
    workerReportNoteBody(note),
    workerReportNoteClientMessageId(row.message_id)
  )
  if (!written) {
    const wait = Math.min(POST_RETRY_MS * 2 ** row.attempts, POST_RETRY_MAX_MS)
    moveReport(db, posting, { attempts: row.attempts + 1, dueAt: Date.now() + wait })
    return false
  }
  if (moveReport(db, posting, { state: 'posted' })) {
    tellOwner(runtime, bot, sessionId, report)
  }
  return true
}

/** The chat's row draws no attention on its own, so the owner hears of it as of any finished work. */
function tellOwner(
  runtime: ReportDeliveryRuntime,
  bot: Bot,
  sessionId: string,
  report: OwnersWorkerReport
): void {
  if (bot.paused || !bot.notifications.taskComplete) {
    return
  }
  runtimeBotOwnerNotice(runtime).notify({
    id: `worker-report:${report.messageId}`,
    title: botOwnerNoticeText('workerReported', { bot: bot.name }),
    body: `${report.worker}: ${report.report.split('\n', 1)[0]}`,
    worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
    paneKey: chatPaneKey(sessionId)
  })
}
