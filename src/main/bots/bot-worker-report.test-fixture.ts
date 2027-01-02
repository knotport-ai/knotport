// A bot's chat with its workers' reports: the chat's real journal behind a real host, and the real
// orchestration database the reports, the asks and their states live in. Only the runtime around them is
// a stand-in, and rows the agent would write are written by the case.
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalItemIdentity } from '../../shared/agent-session/journal/agent-session-journal-identity'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem,
  AgentJournalTurnItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import {
  isKnotportSessionId,
  type KnotportSessionId
} from '../../shared/agent-session/identity/knotport-session-address'
import type { Bot } from '../../shared/bot-types'
import { workerReportNoteOf, type WorkerReportNote } from '../../shared/bots/bot-worker-report-note'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { HOST_TEST_NOW } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { DispatchCreator } from '../runtime/orchestration/db/dispatch-depth'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { MessageRow } from '../runtime/orchestration/db/orchestration-records'
import {
  getOwnerWorkerReport,
  recordOwnerReportTellings,
  recordWorkerRequestTurn,
  type OwnerWorkerReportRow
} from '../runtime/orchestration/db/bot-requests/owner-worker-reports'
import { backUpWorkerReports, type ReportBackstopRuntime } from './bot-worker-report-backstop'
import { BOT_REPORT_ASK_MAIL_PREFIX } from './bot-worker-report-delivery'
import type { startWorkerReportBackstop } from './bot-worker-report-schedule'

function sessionId(id: string): KnotportSessionId {
  if (!isKnotportSessionId(id)) {
    throw new Error('the fixture needs Knotport session ids')
  }
  return id
}
export const REPORT_CHAT = sessionId('7d3c1e52-9a4b-4f0e-8c21-5b6a7f8e9d01')
export const OTHER_CHAT = sessionId('8e4d2f63-0b5c-4a1f-9d32-6c7b8a9f0e12')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the backstop reads only these fields of a bot.
export const REPORT_BOT = {
  id: 'scout',
  name: 'Scout',
  folderWorkspaceId: 'scout-home',
  notifications: { taskComplete: true }
} as unknown as Bot

const text = (words: string) => [{ type: 'text' as const, text: words }]

type TurnInput = { mail: readonly string[]; unread?: true } | { owner: string }
/** What happens in a turn, in order: words of the agent, a command it `runs`, mail or the owner's words
 *  joining it, the reports it says its reply `tells` (a command too; its host may not say which turn ran).
 *  Mail the agent hasn't read yet as it joins, or that never shows in the chat, is read once it `reads` it. */
export type TurnStep =
  | { says: string }
  | TurnInput
  | { reads: readonly string[] }
  | { runs: string }
  | { tells: readonly string[]; turnUnknown?: true }
export type TurnEnd = Pick<AgentJournalTurnItem, 'state' | 'outcome' | 'steered'>
const DONE: TurnEnd = { state: 'completed', outcome: 'success' }

export type ReportChatFixture = Awaited<ReturnType<typeof openReportChat>>

/** Needs a faked `Date`: the chat's journal, its mail and its reports all run on it. */
export async function openReportChat() {
  vi.setSystemTime(HOST_TEST_NOW)
  const rig: QueuedMessageTestRig = await createQueuedMessageTestRig({
    sessionId: REPORT_CHAT,
    location: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: `folder:${REPORT_BOT.folderWorkspaceId}`,
      workspaceKind: 'folder'
    },
    now: () => Date.now()
  })
  setStructuredAgentSessionHost(rig.host)
  let db = new OrchestrationDb(join(rig.root, 'orchestration.db'))
  const runId = db.createRun({
    objective: 'Paper check',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorKnotportSessionId: REPORT_CHAT
  }).id
  const dispatchOwnerNotice = vi.fn()
  const notifyMessageArrived = vi.fn()
  const state = { enabled: true, ownerOnly: true }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the backstop calls only these runtime methods.
  const runtime = {
    bots: { enabled: () => state.enabled, list: () => [REPORT_BOT] },
    botSessions: { ownerOnlyChat: () => state.ownerOnly },
    getOrchestrationDb: () => db,
    getExistingOrchestrationDb: () => db,
    ensureStructuredAgentSessionHost: async () => {},
    notifyMessageArrived,
    dispatchOwnerNotice,
    isWorkspaceNotificationMuted: () => false,
    requireStore: () => ({ getSettings: () => ({ notifications: {} }) })
  } as unknown as ReportBackstopRuntime & Parameters<typeof startWorkerReportBackstop>[0]

  let rows = 0
  let running = 0
  const identity = (turnId: string): AgentJournalItemIdentity => ({
    provider: 'codex',
    threadId: 'thread',
    turnId,
    ordinal: rows++
  })
  /** Each row a moment after the one before, as a journal's are. */
  const write = async (
    key: AgentJournalItemIdentity,
    body: AgentJournalItemBody,
    turnScope: AgentJournalTurnScope = { kind: 'thread' }
  ): Promise<string> => {
    vi.setSystemTime(Date.now() + 1)
    await rig.journal(REPORT_CHAT).appendItem(key, body, {
      fence: 1,
      turnScope,
      observedAt: Date.now()
    })
    return agentJournalItemKey(key)
  }
  const userRow = (step: TurnInput): AgentJournalItemBody => ({
    kind: 'message',
    role: 'user',
    blocks: text('owner' in step ? step.owner : 'New mail.'),
    ...('mail' in step
      ? {
          from: {
            kind: 'agent',
            senders: [],
            orchestration: {
              message: 'mail-notice',
              mailbox: `run:${runId}`,
              dispatchId: null,
              messages: step.mail.map((messageId) => ({ messageId, runId, from: 'worker' }))
            }
          }
        }
      : {})
  })

  /** One turn of the chat: what opened it (null: the agent went on by itself), what happened in it and
   *  how it ended; `end: null` leaves it running, to be ended by `finish`. */
  const turn = async (
    turnId: string,
    opens: TurnInput | null,
    steps: readonly TurnStep[] = [],
    end: TurnEnd | null = DONE
  ): Promise<{
    itemId: string
    finish: (steps?: readonly TurnStep[], end?: TurnEnd) => Promise<void>
  }> => {
    const userItemId = opens ? await write(identity(`${turnId}-asked`), userRow(opens)) : undefined
    if (opens && 'mail' in opens) {
      take(opens.mail)
    }
    const key = identity(turnId)
    const startedAt = Date.now()
    const body = { kind: 'turn', turnId, startedAt, ...(userItemId ? { userItemId } : {}) } as const
    const itemId = await write(key, { ...body, state: 'running' })
    running++
    const scope: AgentJournalTurnScope = { kind: 'turn', turnItemId: itemId }
    const does = (did: AgentJournalItemBody) => write(identity(turnId), did, scope)
    const run = (command: string) =>
      does({ kind: 'tool-call', name: 'Bash', input: { command }, state: 'completed' })
    const happen = async (all: readonly TurnStep[]): Promise<void> => {
      for (const step of all) {
        if ('says' in step) {
          await does({ kind: 'message', role: 'assistant', blocks: text(step.says) })
        } else if ('reads' in step) {
          take(step.reads)
        } else if ('tells' in step) {
          await run(`knotport bot report-told ${step.tells.join(' ')}`)
          recordOwnerReportTellings(db, step.tells, step.turnUnknown ? null : itemId)
        } else if ('runs' in step) {
          await run(step.runs)
        } else {
          await write(identity(`${turnId}-joined`), userRow(step), scope)
          if ('mail' in step && !step.unread) {
            take(step.mail)
          }
        }
      }
    }
    const finish = async (more: readonly TurnStep[] = [], how: TurnEnd = DONE): Promise<void> => {
      await happen(more)
      await write(key, { ...body, ...how, completedAt: Date.now() + 1 })
      running--
    }
    await happen(steps)
    if (end) {
      await finish([], end)
    }
    return { itemId, finish }
  }

  const take = (ids: readonly string[]): void => {
    vi.setSystemTime(Date.now() + 1)
    db.markAsRead([...ids], { kind: 'session', sessionId: REPORT_CHAT })
  }

  /** Starts a worker for the chat; workers of one `request` turn were asked for together. */
  const startWorker = (title: string, request?: string, creator?: DispatchCreator): string => {
    const { id } = db.createStartingWorkerDispatch({
      creator: creator ?? { kind: 'session', knotportSessionId: REPORT_CHAT },
      maxDepth: Number.MAX_SAFE_INTEGER,
      taskSpec: title,
      taskTitle: title,
      taskRunId: runId,
      startOptions: {}
    }).dispatch
    if (request) {
      recordWorkerRequestTurn(db, id, request)
    }
    return id
  }
  const settle = (dispatchId: string, status = 'completed'): void => {
    db.db.prepare('UPDATE dispatch_contexts SET status = ? WHERE id = ?').run(status, dispatchId)
  }
  /** The worker reports; its mail waits for the chat to take it. */
  const report = (
    dispatchId: string,
    over: Partial<Parameters<OrchestrationDb['insertMessage']>[0]> = {}
  ): string => {
    settle(dispatchId)
    return db.insertMessage({
      from: `dispatch:${dispatchId}`,
      to: `run:${runId}`,
      subject: 'Paper checked',
      body: 'Two sections are over length.',
      type: 'worker_done',
      priority: 'normal',
      payload: JSON.stringify({ dispatchId, outcome: 'succeeded' }),
      runId,
      senderDispatchId: dispatchId,
      ...over
    }).id
  }

  const chat = { sessionId: REPORT_CHAT, bot: REPORT_BOT }
  /** The turn's end as the host tells it: its reply first, then, unless work goes on, its end. */
  const ended = async (turnId: string, { held = false } = {}): Promise<boolean> => {
    await backUpWorkerReports(runtime, chat, { on: 'reply', turnId })
    return held ? false : backUpWorkerReports(runtime, chat, { on: 'end', turnId })
  }
  /** The chat's published status follows its journal a moment later. */
  const atRest = async (): Promise<void> => {
    const until = performance.now() + 5_000
    while (
      running === 0 &&
      rig.host.readStatusSummary(REPORT_CHAT)?.status === 'working' &&
      performance.now() < until
    ) {
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  const due = async (): Promise<boolean> => {
    await atRest()
    return backUpWorkerReports(runtime, chat, { on: 'due' })
  }
  /** Time goes by, then every report whose own time came is looked at. */
  const later = (ms: number): Promise<boolean> => {
    vi.setSystemTime(Date.now() + ms)
    return due()
  }

  const row = (messageId: string): OwnerWorkerReportRow => {
    const found = getOwnerWorkerReport(db, messageId)
    if (!found) {
      throw new Error(`no report ${messageId} was kept`)
    }
    return found
  }
  const asks = (): MessageRow[] =>
    db.getInbox(100).filter(({ id }) => id.startsWith(BOT_REPORT_ASK_MAIL_PREFIX))
  const journalRows = async (): Promise<AgentJournalRenderItem[]> => {
    const page = await rig.host.history({ sessionId: REPORT_CHAT, direction: 'tail' })
    expect(page.ok).toBe(true)
    return page.ok ? page.page.items : []
  }
  /** The reports the chat holds as Knotport posted them. */
  const posted = async (): Promise<WorkerReportNote[]> =>
    (await journalRows()).flatMap(({ body }) => workerReportNoteOf(body) ?? [])

  return {
    rig,
    get db() {
      return db
    },
    runId,
    runtime,
    chat,
    state,
    dispatchOwnerNotice,
    notifyMessageArrived,
    turn,
    take,
    startWorker,
    settle,
    report,
    ended,
    due,
    later,
    row,
    asks,
    journalRows,
    posted,
    /** The app dies where it is and starts again on what it had saved. */
    async restart(): Promise<void> {
      db.close()
      db = new OrchestrationDb(join(rig.root, 'orchestration.db'))
      await rig.crashRestartHostFromDisk()
      setStructuredAgentSessionHost(rig.host)
      running = 0
    },
    async close(): Promise<void> {
      setStructuredAgentSessionHost(null)
      db.close()
      await rig.dispose()
    }
  }
}
