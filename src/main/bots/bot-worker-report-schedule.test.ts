// Reports come back in their own time, in this run of the app or the next one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  pruneOwnerWorkerReports,
  workerRequestOf
} from '../runtime/orchestration/db/bot-requests/owner-worker-reports'
import {
  OTHER_CHAT,
  openReportChat,
  REPORT_CHAT,
  type ReportChatFixture
} from './bot-worker-report.test-fixture'
import { BOT_REPORT_ASK_WAIT_MS } from './bot-worker-report-delivery'
import { REPORTS_AFTER_START_MS, startWorkerReportBackstop } from './bot-worker-report-schedule'

const MINUTE = 60_000
let chat: ReportChatFixture
let stop: (() => void) | undefined
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  chat = await openReportChat()
})
afterEach(async () => {
  stop?.()
  stop = undefined
  vi.restoreAllMocks()
  await chat.close()
  vi.useRealTimers()
})

/** From here on only the clock of the case runs timers. */
function start(): void {
  const now = Date.now()
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now })
  stop = startWorkerReportBackstop(chat.runtime)
}
/** Time goes by; what it set off is over once `done` holds. */
async function pass(ms: number, done: () => boolean = () => true): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
  const until = performance.now() + 5_000
  while (!done() && performance.now() < until) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  // Let whatever a look still does finish, so a case sees all of it.
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

describe('while the app runs', () => {
  it('posts a report nobody took, once its time is up, without another turn', async () => {
    start()
    const mail = chat.report(chat.startWorker('Check the paper'))
    await pass(10 * MINUTE - 1)
    expect(chat.row(mail).state).toBe('waiting')
    await pass(1, () => chat.row(mail).state === 'posted')
    expect(chat.row(mail).state).toBe('posted')
  })

  it('keeps trying a chat whose journal cannot be read, without spinning', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    start()
    const mail = chat.report(chat.startWorker('Check the paper'))
    const read = vi.spyOn(chat.rig.host, 'journalReads').mockRejectedValue(new Error('locked'))
    await pass(10 * MINUTE, () => warned.mock.calls.length > 0)
    expect(chat.row(mail).due_at).toBe(Date.now() + 5 * MINUTE)
    await pass(4 * MINUTE)
    expect(read).toHaveBeenCalledTimes(1)
    read.mockRestore()
    await pass(MINUTE, () => chat.row(mail).state === 'posted')
    expect(chat.row(mail).state).toBe('posted')
  })

  it("leaves another profile's chats alone and drops what no bot was asked", async () => {
    const elsewhere = chat.report(
      chat.startWorker('Other chat', undefined, { kind: 'session', knotportSessionId: OTHER_CHAT })
    )
    start()
    await pass(60 * MINUTE)
    expect(chat.row(elsewhere)).toMatchObject({ state: 'waiting', attempts: 0 })
    const mail = chat.report(chat.startWorker('Check the paper'))
    vi.spyOn(chat.runtime.bots, 'list').mockReturnValue([])
    await pass(10 * MINUTE, () => chat.row(mail).state === 'dropped')
    expect(chat.row(mail).state).toBe('dropped')
  })
})

describe('after a restart', () => {
  it('asks for a report the app died on, then posts it when that is not answered either', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    // Read, and then nothing: the app died in the middle of the turn.
    await chat.turn('t1', { mail: [mail] }, [{ says: 'Two sect' }], null)
    vi.setSystemTime(Date.now() + 60 * MINUTE)
    await chat.restart()
    await chat.rig.host.history({ sessionId: REPORT_CHAT, direction: 'tail' })
    start()
    // Chats restored at start take their own mail first.
    await pass(REPORTS_AFTER_START_MS - 1)
    expect(chat.asks()).toEqual([])
    await pass(1, () => chat.asks().length > 0)
    expect(chat.row(mail).state).toBe('asked')

    stop?.()
    vi.setSystemTime(Date.now() + BOT_REPORT_ASK_WAIT_MS)
    const askId = chat.asks()[0]!.id
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    await chat.restart()
    start()
    await pass(REPORTS_AFTER_START_MS, () => chat.row(mail).state === 'posted')
    expect(await chat.posted()).toMatchObject([{ messageId: mail }])
    expect(chat.db.getMessageById(askId)?.read).toBe(1)
    expect(chat.asks()).toHaveLength(1)
  })

  it('lets a restored chat deal with a report that came long before', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    vi.setSystemTime(Date.now() + 12 * 60 * MINUTE)
    await chat.restart()
    const since = Date.now()
    await chat.rig.host.history({ sessionId: REPORT_CHAT, direction: 'tail' })
    const running = await chat.turn('t1', { mail: [mail] }, [], null)
    vi.setSystemTime(since)
    start()
    await pass(REPORTS_AFTER_START_MS + MINUTE)
    expect(chat.row(mail).state).toBe('waiting')
    await running.finish([{ says: 'Two sections are over length.' }])
    expect(await chat.ended('t1')).toBe(false)
    expect(chat.row(mail).state).toBe('told')
  })

  it('finishes a post it died in the middle of, once', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    await chat.later(10 * MINUTE)
    expect(chat.row(mail).state).toBe('posted')
    // The chat holds the row; the app died before it could write that down.
    chat.db.db.prepare("UPDATE owner_worker_reports SET state = 'posting', settled_at = NULL").run()
    chat.dispatchOwnerNotice.mockClear()
    await chat.restart()
    start()
    await pass(REPORTS_AFTER_START_MS, () => chat.row(mail).state === 'posted')
    expect(await chat.posted()).toHaveLength(1)
    expect(chat.dispatchOwnerNotice).toHaveBeenCalledTimes(1)
  })

  it('installs no chat host while no report is open', async () => {
    const install = vi.spyOn(chat.runtime, 'ensureStructuredAgentSessionHost')
    start()
    expect(vi.getTimerCount()).toBe(0)
    setStructuredAgentSessionHost(null)
    const mail = chat.report(chat.startWorker('Check the paper'))
    install.mockImplementation(async () => setStructuredAgentSessionHost(chat.rig.host))
    await pass(10 * MINUTE, () => chat.row(mail).state === 'posted')
    expect(install).toHaveBeenCalledTimes(1)
  })
})

describe('after more than a month off', () => {
  const MONTH = 31 * 24 * 60 * MINUTE

  it.each(['waiting', 'asked', 'posting'] as const)(
    'still brings its owner a report that was %s',
    async (state) => {
      const mail = chat.report(chat.startWorker('Check the paper', 'request-1'))
      if (state !== 'waiting') {
        await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
        await chat.ended('t1')
      }
      if (state === 'posting') {
        chat.db.db.prepare("UPDATE owner_worker_reports SET state = 'posting'").run()
      }
      expect(chat.row(mail).state).toBe(state)
      vi.setSystemTime(Date.now() + MONTH)
      await chat.restart()
      start()
      expect(workerRequestOf(chat.db, chat.row(mail).dispatch_id)).not.toBeNull()
      await pass(REPORTS_AFTER_START_MS, () => chat.row(mail).state === 'posted')
      expect(await chat.posted()).toMatchObject([
        { messageId: mail, report: 'Paper checked\n\nTwo sections are over length.' }
      ])
    }
  )

  it('forgets the ones that were settled, with the turns that started their workers', async () => {
    const worker = chat.startWorker('Check the paper', 'request-1')
    const mail = chat.report(worker)
    await chat.turn('t1', { mail: [mail] }, [{ says: 'Two sections are over length.' }])
    await chat.ended('t1')
    expect(chat.row(mail).state).toBe('told')
    pruneOwnerWorkerReports(chat.db, Date.now() + 29 * 24 * 60 * MINUTE)
    expect(chat.row(mail)).toBeDefined()
    pruneOwnerWorkerReports(chat.db, Date.now() + MONTH)
    expect(() => chat.row(mail)).toThrow()
    expect(workerRequestOf(chat.db, worker)).toBeNull()
  })

  it('keeps every worker of a request while one of its reports is open', async () => {
    const paper = chat.startWorker('Check the paper', 'request-1')
    const figures = chat.startWorker('Check the figures', 'request-1')
    chat.report(paper)
    pruneOwnerWorkerReports(chat.db, Date.now() + MONTH)
    expect(workerRequestOf(chat.db, paper)?.dispatchIds.toSorted()).toEqual(
      [paper, figures].toSorted()
    )
  })
})

it('drops the reports of a chat that was deleted, and of no other', async () => {
  const mail = chat.report(chat.startWorker('Check the paper'))
  const elsewhere = chat.report(
    chat.startWorker('Other chat', undefined, { kind: 'session', knotportSessionId: OTHER_CHAT })
  )
  const { store } = chat.rig.host.deps
  vi.spyOn(store, 'getConversation').mockReturnValue(null)
  vi.spyOn(store, 'listConversations').mockReturnValue([])
  store.deletedChats.add({ chatId: REPORT_CHAT, sessionIds: [REPORT_CHAT], conversations: [] })
  start()
  await pass(10 * MINUTE, () => chat.row(mail).state === 'dropped')
  expect(chat.row(mail).state).toBe('dropped')
  expect(chat.row(elsewhere).state).toBe('waiting')
  expect(chat.asks()).toEqual([])
})
