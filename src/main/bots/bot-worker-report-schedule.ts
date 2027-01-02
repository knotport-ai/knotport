// Each open report is looked at again when its own time comes, whatever its chat does meanwhile, and after a
// restart: one timer, for the first report due in a chat this app runs. No report open, no timer.
import type { Bot } from '../../shared/bot-types'
import { createBotLookupIndex } from '../../shared/bots/bot-lookup-index'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  readAgentSessionRecordStore,
  resolveLineageRunningSession
} from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { pruneOwnerWorkerReports } from '../runtime/orchestration/db/bot-requests/owner-worker-report-retention'
import {
  listenForOwnerWorkerReports,
  openOwnerWorkerReports,
  type OwnerWorkerReportRow
} from '../runtime/orchestration/db/bot-requests/owner-worker-reports'
import { requireStructuredHostUnlessShuttingDown } from './bot-structured-host'
import {
  backUpWorkerReports,
  setReportSchedule,
  type ReportBackstopRuntime
} from './bot-worker-report-backstop'
import { moveReport } from './bot-worker-report-delivery'
import { chatRootOf } from './bot-worker-report-read'

/** Restored chats take their waiting mail first. */
export const REPORTS_AFTER_START_MS = 3 * 60_000
const LOOK_AGAIN_MS = 5 * 60_000
const LONGEST_TIMER_MS = 6 * 60 * 60_000

type ScheduleRuntime = ReportBackstopRuntime &
  Pick<KnotportRuntimeService, 'getExistingOrchestrationDb' | 'ensureStructuredAgentSessionHost'>

/** The chat a report belongs in now, by the /clear lineage of the one that asked: 'elsewhere' when this
 *  app doesn't have it (another profile's), `bot: null` when it is no bot's or was deleted here. */
function chatOf(
  sessionId: string,
  botAt: (workspaceId: string) => Bot | null
): { sessionId: string; bot: Bot | null } | 'elsewhere' {
  if (getStructuredAgentSessionHost()?.deps.store.deletedChats.hasSession(sessionId)) {
    return { sessionId, bot: null }
  }
  const running = resolveLineageRunningSession(readAgentSessionRecordStore(), sessionId)
  return running.kind === 'here'
    ? { sessionId: running.sessionId, bot: botAt(running.record.location.workspaceId) }
    : 'elsewhere'
}

/** Looks at reports as they come due, from now on; the returned function stops it. */
export function startWorkerReportBackstop(runtime: ScheduleRuntime): () => void {
  const bots = createBotLookupIndex(() => runtime.bots.list())
  const since = Date.now()
  let from = since + REPORTS_AFTER_START_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let looking = false

  const openHere = (): OwnerWorkerReportRow[] => {
    const db = runtime.getExistingOrchestrationDb()
    const rows = db ? openOwnerWorkerReports(db) : []
    // Before the chats are read, every report may be one of theirs.
    return rows.length > 0 && readAgentSessionRecordStore()
      ? rows.filter((row) => chatOf(row.session_id, bots.byHome) !== 'elsewhere')
      : rows
  }

  const plan = (): void => {
    clearTimeout(timer)
    if (stopped || looking) {
      return
    }
    const [first] = openHere()
    if (first) {
      const wait = Math.max(first.due_at, from) - Date.now()
      timer = setTimeout(() => void look(), Math.min(Math.max(wait, 1_000), LONGEST_TIMER_MS))
      timer.unref?.()
    }
  }

  const look = async (): Promise<void> => {
    looking = true
    try {
      if (openHere().some((row) => row.due_at <= Date.now())) {
        await requireStructuredHostUnlessShuttingDown(runtime)
        await lookAtDue()
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        // Shutting down: the next start takes these reports up.
        stopped = true
        return
      }
      warn(error)
      from = Date.now() + LOOK_AGAIN_MS
    } finally {
      looking = false
      plan()
    }
  }

  const lookAtDue = async (): Promise<void> => {
    const due = openHere().filter((row) => row.due_at <= Date.now())
    const byChat = Map.groupBy(due, (row) => chatRootOf(row.session_id))
    for (const rows of byChat.values()) {
      const chat = chatOf(rows[0]!.session_id, bots.byHome)
      if (chat === 'elsewhere') {
        continue
      }
      const { sessionId, bot } = chat
      const db = runtime.getOrchestrationDb()
      if (!bot) {
        rows.forEach((row) => moveReport(db, row, { state: 'dropped' }))
        continue
      }
      try {
        await backUpWorkerReports(runtime, { sessionId, bot }, { on: 'due' })
      } catch (error) {
        warn(error)
        rows.forEach((row) => moveReport(db, row, { dueAt: Date.now() + LOOK_AGAIN_MS }))
      }
    }
  }

  const db = runtime.getExistingOrchestrationDb()
  if (db) {
    pruneOwnerWorkerReports(db)
  }
  setReportSchedule(runtime, { since, plan })
  const unlisten = listenForOwnerWorkerReports(plan)
  plan()
  return () => {
    stopped = true
    clearTimeout(timer)
    unlisten()
  }
}

function warn(error: unknown): void {
  console.warn("[bots] a worker's report could not be looked at", error)
}
