// Asking for a report, posting it and telling the owner of it each happen once per report, whoever decides
// it and however often: a write the chat did not take is no post, and a posted report needs no answer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openReportChat, type ReportChatFixture } from './bot-worker-report.test-fixture'
import { BOT_REPORT_ASK_WAIT_MS, moveReport, postReport } from './bot-worker-report-delivery'
import { ownersWorkerReport } from './bot-worker-report-read'
import { withGatewayStatusGroups } from '../runtime/gateway/gateway-status-groups'
import { visibleThreadRows } from '../runtime/gateway/gateway-visible-thread'

const MINUTE = 60_000

let chat: ReportChatFixture
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  chat = await openReportChat()
})
afterEach(async () => {
  vi.restoreAllMocks()
  await chat.close()
  vi.useRealTimers()
})

async function asked(): Promise<{ mail: string; ask: string }> {
  const mail = chat.report(chat.startWorker('Check the paper'))
  await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
  await chat.ended('t1')
  return { mail, ask: chat.asks()[0]!.id }
}
const unread = (id: string): boolean => chat.db.getMessageById(id)?.read === 0

describe('posting a report', () => {
  it.each([
    ['refused', async () => false],
    [
      'failed',
      async () => {
        throw new Error('disk full')
      }
    ]
  ])('is tried again after a write that %s, and only then tells the owner', async (_, write) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { mail } = await asked()
    const append = vi.spyOn(chat.rig.host, 'appendAgentStart').mockImplementation(write)
    expect(await chat.later(BOT_REPORT_ASK_WAIT_MS)).toBe(false)
    expect(append).toHaveBeenCalledTimes(1)
    expect(chat.row(mail)).toMatchObject({ state: 'posting', attempts: 1, settled_at: null })
    expect(chat.dispatchOwnerNotice).not.toHaveBeenCalled()
    // Not before its next try is due, which comes later each time.
    expect(await chat.later(MINUTE - 1)).toBe(false)
    expect(append).toHaveBeenCalledTimes(1)
    expect(await chat.later(1)).toBe(false)
    expect(chat.row(mail)).toMatchObject({ attempts: 2, due_at: Date.now() + 2 * MINUTE })

    append.mockRestore()
    expect(await chat.later(2 * MINUTE)).toBe(true)
    expect(await chat.posted()).toHaveLength(1)
    expect(chat.row(mail).state).toBe('posted')
    expect(chat.dispatchOwnerNotice).toHaveBeenCalledTimes(1)
  })

  it('takes back the ask nobody read, so its bot is not woken for it any more', async () => {
    const { mail, ask } = await asked()
    expect(unread(ask)).toBe(true)
    expect(await chat.later(BOT_REPORT_ASK_WAIT_MS)).toBe(true)
    expect(unread(ask)).toBe(false)
    expect(chat.row(mail).state).toBe('posted')
    // Had it been on its way all the same, that turn's silence posts and tells nothing twice.
    chat.notifyMessageArrived.mockClear()
    await chat.turn('t2', { mail: [ask] }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t2')).toBe(false)
    expect(await chat.later(60 * MINUTE)).toBe(false)
    expect(await chat.posted()).toHaveLength(1)
    expect(chat.dispatchOwnerNotice).toHaveBeenCalledTimes(1)
    expect(chat.notifyMessageArrived).not.toHaveBeenCalled()
  })

  it('happens once when its time and its turn end come together', async () => {
    const { ask } = await asked()
    await chat.turn('t2', { mail: [ask] }, [{ says: 'NO_REPLY' }])
    vi.setSystemTime(Date.now() + BOT_REPORT_ASK_WAIT_MS)
    const append = vi.spyOn(chat.rig.host, 'appendAgentStart')
    await Promise.all([chat.ended('t2'), chat.due(), chat.ended('t2'), chat.due()])
    expect(append).toHaveBeenCalledTimes(1)
    expect(await chat.posted()).toHaveLength(1)
    expect(chat.dispatchOwnerNotice).toHaveBeenCalledTimes(1)
  })

  it('happens once, and is told once, whoever else holds the same row', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    const waiting = chat.row(mail)
    expect(moveReport(chat.db, waiting, { state: 'posting' })).toBe(true)
    const posting = chat.row(mail)
    const report = ownersWorkerReport(chat.db, chat.chat.sessionId, mail)!
    const post = (): Promise<boolean> =>
      postReport(chat.runtime, chat.chat, { row: posting, report })
    await Promise.all([post(), post()])
    expect(await chat.posted()).toHaveLength(1)
    expect(chat.dispatchOwnerNotice).toHaveBeenCalledTimes(1)

    // Who read it before that moves it no more.
    const settled = chat.row(mail)
    expect(settled.state).toBe('posted')
    expect(moveReport(chat.db, waiting, { state: 'told' })).toBe(false)
    expect(moveReport(chat.db, posting, { attempts: 1 })).toBe(false)
    expect(chat.row(mail)).toEqual(settled)
  })

  it('is not needed once its bot told the owner between two tries', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { mail, ask } = await asked()
    chat.take([ask])
    const append = vi.spyOn(chat.rig.host, 'appendAgentStart').mockResolvedValue(false)
    await chat.later(BOT_REPORT_ASK_WAIT_MS)
    append.mockRestore()
    await chat.turn('t2', { mail: [ask] }, [{ says: 'Two sections are over length.' }])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.row(mail).state).toBe('told')
    expect(await chat.later(60 * MINUTE)).toBe(false)
    expect(await chat.posted()).toEqual([])
    expect(chat.dispatchOwnerNotice).not.toHaveBeenCalled()
  })
})

describe('a posted report on a phone', () => {
  /** What a phone gets of the line the chat holds. */
  async function onPhone(over: Parameters<ReportChatFixture['report']>[1]) {
    const mail = chat.report(chat.startWorker('Check the paper'), over)
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    await chat.later(BOT_REPORT_ASK_WAIT_MS)
    const items = await chat.journalRows()
    const [row] = withGatewayStatusGroups(visibleThreadRows(items), items, []).slice(-1)
    return JSON.parse(JSON.stringify(row))
  }

  it('has every word, link and path of it', async () => {
    const row = await onPhone({
      subject: 'Paper checked',
      body: 'Two sections are over length:\n\n- 4.2\n- 5.1\n\n[Marked copy](/work/papers/marked.pdf)'
    })
    expect(row).toMatchObject({
      kind: 'bot_reply',
      text: 'Report from Check the paper · finished\n\nPaper checked\n\nTwo sections are over length:\n\n- 4.2\n- 5.1\n\n[Marked copy](/work/papers/marked.pdf)'
    })
    expect(row).not.toHaveProperty('grouped')
    expect(row).not.toHaveProperty('cut')
  })

  it('keeps the file only its facts name when it is too long, and says it was cut', async () => {
    const row = await onPhone({
      subject: 'Paper checked',
      body: 'Every section was read. '.repeat(375).trim(),
      payload: JSON.stringify({ outcome: 'succeeded', reportPath: '/work/papers/report.md' })
    })
    expect(row).toMatchObject({ kind: 'bot_reply', cut: true })
    expect(row.text).toMatch(/[a-z.]…\n\n`\/work\/papers\/report\.md`$/u)
    expect(row.text).toHaveLength(
      'Report from Check the paper · finished\n\n'.length + (await chat.posted())[0]!.report.length
    )
  })
})

describe('asking for a report', () => {
  it('happens once however often its turn end is told', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    const results = await Promise.all([chat.ended('t1'), chat.ended('t1'), chat.ended('t1')])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(chat.asks()).toHaveLength(1)
    expect(chat.notifyMessageArrived).toHaveBeenCalledTimes(1)
  })

  it('names each ask anew, so an earlier one never stands in for it', async () => {
    const first = await asked()
    await chat.turn('t2', { mail: [first.ask] }, [{ says: 'Two sections are over length.' }])
    await chat.ended('t2')
    const second = chat.report(chat.startWorker('Check the menu'))
    await chat.turn('t3', { mail: [second] }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t3')).toBe(true)
    expect(new Set(chat.asks().map(({ id }) => id)).size).toBe(2)
    expect(JSON.parse(chat.asks()[0]!.payload ?? '')).toMatchObject({ workerReports: [second] })
  })

  it('is taken back when the turn that went on told the owner after all', async () => {
    const { mail, ask } = await asked()
    await chat.turn('t2', null, [{ says: 'Two sections are over length.' }])
    await chat.ended('t2')
    expect(chat.row(mail).state).toBe('told')
    expect(unread(ask)).toBe(false)
  })

  it('stays with its bot while another report it names is still untold', async () => {
    const one = chat.report(chat.startWorker('Check the paper', 'r1'))
    const two = chat.report(chat.startWorker('Check the menu', 'r1'), {
      subject: 'Menu checked',
      body: 'The lunch menu has one broken link.'
    })
    await chat.turn('t1', { mail: [one, two] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    const ask = chat.asks()[0]!.id
    await chat.turn('t2', null, [{ tells: [two] }, { says: 'The lunch menu has one broken link.' }])
    await chat.ended('t2')
    expect([chat.row(one).state, chat.row(two).state]).toEqual(['asked', 'told'])
    expect(unread(ask)).toBe(true)
  })
})

it('keeps the workspace of a worker whose owner has not heard of it', async () => {
  const { workspacesWorkersHold } =
    await import('../runtime/orchestration/db/worker-dispatch/worker-workspace-rest')
  const worker = chat.startWorker('Check the paper')
  const mail = chat.report(worker)
  chat.db.db
    .prepare(
      "UPDATE worker_dispatches SET state = 'succeeded', worktree_id = ? WHERE dispatch_id = ?"
    )
    .run('folder:paper', worker)
  chat.take([mail])
  expect(workspacesWorkersHold(chat.db, ['folder:paper'])).toEqual(new Set(['folder:paper']))
  await chat.turn('t1', { mail: [mail] }, [{ says: 'Two sections are over length.' }])
  await chat.ended('t1')
  expect(workspacesWorkersHold(chat.db, ['folder:paper'])).toEqual(new Set())
})
