// The turn a report opens is told that its owner is waiting for it, when they are.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isKnotportSessionId } from '../../shared/agent-session/identity/knotport-session-address'
import type { DispatchCreator } from '../runtime/orchestration/db/dispatch-depth'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  getOwnerWorkerReport,
  moveOwnerWorkerReport,
  recordWorkerRequestTurn
} from '../runtime/orchestration/db/bot-requests/owner-worker-reports'
import { runtimeBotWork, type BotWorkRuntime } from './bot-work-runtime'
import { BOT_REPORT_TURN_NOTE } from './bot-work-turn-note'
import * as botSessionTabs from './bot-session-tabs'
import { bringsOwnersReport, ownerWaitsForReport } from './bot-worker-report-read'
import { makeTestBot } from './bot.test-fixture'

const HOME = '7d3c1e52-9a4b-4f0e-8c21-5b6a7f8e9d01'
if (!isKnotportSessionId(HOME)) {
  throw new Error('fixture needs a Knotport session id')
}
const OWNER_ASKED: DispatchCreator = { kind: 'session', knotportSessionId: HOME }

let db: OrchestrationDb
let runId: string
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
  runId = db.createRun({
    objective: 'Paper check',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorKnotportSessionId: HOME
  }).id
})
afterEach(() => {
  vi.restoreAllMocks()
  db.close()
})

function startWorker(title: string, request?: string, creator = OWNER_ASKED): string {
  const { id } = db.createStartingWorkerDispatch({
    creator,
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

function report(dispatchId: string): string {
  db.db.prepare("UPDATE dispatch_contexts SET status = 'completed' WHERE id = ?").run(dispatchId)
  return db.insertMessage({
    from: `dispatch:${dispatchId}`,
    to: `run:${runId}`,
    subject: 'Paper checked',
    type: 'worker_done',
    payload: JSON.stringify({ dispatchId, outcome: 'succeeded' }),
    runId,
    senderDispatchId: dispatchId
  }).id
}

const openedBy = (...mailIds: string[]): Pick<AgentJournalMessageItem, 'from'> => ({
  from: {
    kind: 'agent',
    senders: [],
    orchestration: {
      message: 'mail-notice',
      mailbox: `run:${runId}`,
      dispatchId: null,
      messages: mailIds.map((messageId) => ({ messageId, runId, from: 'worker' }))
    }
  }
})
const brings = (...mailIds: string[]): boolean => bringsOwnersReport(db, HOME, openedBy(...mailIds))

it('says so once every worker of that request is in', () => {
  const one = startWorker('Check the paper', 'request-1')
  const two = startWorker('Check the figures', 'request-1')
  const first = report(one)
  expect(brings(first)).toBe(false)
  const second = report(two)
  // Both at once, or the last after the first was read.
  expect(brings(first, second)).toBe(true)
  moveOwnerWorkerReport(db, getOwnerWorkerReport(db, first)!, { silentAt: 1 })
  expect(brings(second)).toBe(true)
})

it('never waits for the worker of another request', () => {
  const one = startWorker('Check the paper', 'request-1')
  startWorker('Check the menu', 'request-2')
  startWorker('Started by no turn anyone knows')
  expect(brings(report(one))).toBe(true)
})

it('says nothing of what is no news to the owner, or not theirs', () => {
  const mail = report(startWorker('Check the paper'))
  expect(brings(mail)).toBe(true)
  moveOwnerWorkerReport(db, getOwnerWorkerReport(db, mail)!, { state: 'posted' })
  expect(brings(mail)).toBe(false)
  const connector = startWorker('Answer the thread', undefined, {
    ...OWNER_ASKED,
    turnSource: 'connector'
  })
  expect(brings(report(connector))).toBe(false)
  expect(brings()).toBe(false)
  expect(bringsOwnersReport(db, HOME, {})).toBe(false)
  db.recordBotConversationActsFor(HOME, { actsFor: [], triggeredBy: { source: 'schedule' } })
  expect(brings(report(startWorker('Nightly check')))).toBe(false)
})

it('has the mail name the report only in the chat whose owner waits for it', () => {
  const scout = makeTestBot({ id: 'scout' })
  vi.spyOn(botSessionTabs, 'botOfSession').mockImplementation((_bots, id) =>
    id === HOME ? scout : null
  )
  const state = { enabled: true, ownerOnly: true }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only these runtime members.
  const ownerWaits = ownerWaitsForReport({
    bots: { enabled: () => state.enabled, list: () => [scout] },
    botSessions: { ownerOnlyChat: () => state.ownerOnly }
  } as unknown as Parameters<typeof ownerWaitsForReport>[0])
  const waits = (id: string, chat: string = HOME): boolean =>
    ownerWaits(db, db.getMessageById(id)!, chat)

  const mail = report(startWorker('Check the paper'))
  expect(waits(mail)).toBe(true)
  expect(waits(mail, 'an-ordinary-chat')).toBe(false)
  state.ownerOnly = false
  expect(waits(mail)).toBe(false)
  Object.assign(state, { enabled: false, ownerOnly: true })
  expect(waits(mail)).toBe(false)
  state.enabled = true
  // A connector's work is answered in its own thread, and a settled report waits for nobody.
  const connector = startWorker('Answer the thread', undefined, {
    ...OWNER_ASKED,
    turnSource: 'connector'
  })
  expect(waits(report(connector))).toBe(false)
  moveOwnerWorkerReport(db, getOwnerWorkerReport(db, mail)!, { state: 'posted' })
  expect(waits(mail)).toBe(false)
  db.recordBotConversationActsFor(HOME, { actsFor: [], triggeredBy: { source: 'schedule' } })
  expect(waits(report(startWorker('Nightly check')))).toBe(false)
})

it("tells the bot through the runtime's own work record", async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a turn's note reads only these runtime methods.
  const runtime = {
    getOrchestrationDb: () => db,
    linkStore: () => null
  } as unknown as BotWorkRuntime
  const work = runtimeBotWork(runtime, {
    work: () => {
      throw new Error('the record of running workers is not needed for it')
    }
  })
  const opener = (...mailIds: string[]): AgentJournalMessageItem => ({
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: 'New mail.' }],
    ...openedBy(...mailIds)
  })
  const mail = report(startWorker('Check the paper'))
  expect(await work.turnNote(HOME, opener(mail), 'scout')).toBe(BOT_REPORT_TURN_NOTE)
  expect(await work.turnNote(HOME, opener(), 'scout')).toBeNull()
})
