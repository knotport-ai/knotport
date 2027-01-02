// What becomes of a worker's report its owner is waiting for. Each case plays a chat's turns into its
// real journal and reads what its reports came to: told by a reply, asked for once more, or posted.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOT_ITEM_MAIL_SENDER } from '../../shared/bots/bot-item-mail-sender'
import { AGENT_SESSION_RESTART_CONTINUATION_MESSAGE } from '../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import {
  OTHER_CHAT,
  openReportChat,
  REPORT_CHAT,
  type ReportChatFixture
} from './bot-worker-report.test-fixture'
import {
  backUpWorkerReports,
  REPORT_HELD_MS,
  REPORT_OVERDUE_MS,
  REPORT_RELOOK_MS
} from './bot-worker-report-backstop'
import { BOT_REPORT_ASK_WAIT_MS } from './bot-worker-report-delivery'

const MINUTE = 60_000
const PAPER = { subject: 'Paper checked', body: 'Two sections are over length: 4.2 and 5.1.' }
const FIGURES = { subject: 'Figures checked', body: 'Figure 3 is blurred.' }
const CITATIONS = { subject: 'Citations checked', body: 'Every one of the citations resolves.' }
const MENU = { subject: 'Menu checked', body: 'The lunch menu has one broken link.' }

let chat: ReportChatFixture
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  chat = await openReportChat()
})
afterEach(async () => {
  await chat.close()
  vi.useRealTimers()
})

describe('a turn that had a report and said nothing', () => {
  it.each([
    ['NO_REPLY', [{ says: 'NO_REPLY' }]],
    ['an empty message', [{ says: '' }]],
    ['no message at all', []]
  ])('is asked once after %s, then the report is posted', async (_, quiet) => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    await chat.turn('t1', { mail: [mail] }, quiet)
    expect(await chat.ended('t1')).toBe(true)
    const [ask, ...more] = chat.asks()
    expect(more).toEqual([])
    expect(ask).toMatchObject({
      from_handle: BOT_ITEM_MAIL_SENDER,
      to_handle: `knotport_session_id:${REPORT_CHAT}`
    })
    expect(ask!.body).toContain('"Check the paper"')
    expect(chat.notifyMessageArrived).toHaveBeenCalledWith(
      `knotport_session_id:${REPORT_CHAT}`,
      'status'
    )
    expect(await chat.posted()).toEqual([])

    await chat.turn('t2', { mail: [ask!.id] }, quiet)
    expect(await chat.ended('t2')).toBe(true)
    expect(chat.asks()).toHaveLength(1)
    expect(await chat.posted()).toMatchObject([
      {
        messageId: mail,
        worker: 'Check the paper',
        outcome: 'finished',
        report: 'Paper checked\n\nTwo sections are over length.'
      }
    ])
    expect(chat.row(mail).state).toBe('posted')
    expect(chat.dispatchOwnerNotice).toHaveBeenCalledTimes(1)
    expect(chat.dispatchOwnerNotice.mock.calls[0]![0]).toMatchObject({
      title: "Scout's worker reported back",
      body: 'Check the paper: Paper checked'
    })
  })

  it('is left alone once a reply told the owner, at first or when asked', async () => {
    const first = chat.report(chat.startWorker('Check the paper'))
    await chat.turn('t1', { mail: [first] }, [{ says: 'Two sections are over length.' }])
    expect(await chat.ended('t1')).toBe(false)
    expect(chat.row(first).state).toBe('told')
    expect(chat.asks()).toEqual([])

    const second = chat.report(chat.startWorker('Check the menu'), MENU)
    await chat.turn('t2', { mail: [second] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t2')
    await chat.turn('t3', { mail: [chat.asks()[0]!.id] }, [{ says: 'One link is broken.' }])
    expect(await chat.ended('t3')).toBe(false)
    expect(chat.row(second).state).toBe('told')
    expect(await chat.posted()).toEqual([])
  })

  it('says a failed worker could not finish, and where its file is', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), {
      payload: JSON.stringify({ outcome: 'failed', reportPath: '/work/report.md' })
    })
    await chat.turn('t1', { mail: [mail] })
    await chat.ended('t1')
    await chat.turn('t2', { mail: [chat.asks()[0]!.id] })
    await chat.ended('t2')
    expect(await chat.posted()).toMatchObject([
      { outcome: 'couldNotFinish', report: expect.stringContaining('`/work/report.md`') }
    ])
  })

  it('counts the error a failed turn ended with as nothing said', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    await chat.turn('t1', { mail: [mail] }, [{ says: 'API Error: overloaded' }], {
      state: 'completed',
      outcome: 'failure'
    })
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(mail).state).toBe('asked')
  })
})

describe('reports of separate requests', () => {
  it('never wait for each other, however close their workers started', async () => {
    const paper = chat.startWorker('Check the paper', 'request-1')
    vi.setSystemTime(Date.now() + 2 * MINUTE)
    const menu = chat.startWorker('Check the menu', 'request-2')
    const first = chat.report(paper, PAPER)
    await chat.turn('t1', { mail: [first] }, [{ says: 'NO_REPLY' }])
    // The other request still runs, which is no reason to keep this owner waiting.
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.asks()).toHaveLength(1)

    const second = chat.report(menu, MENU)
    await chat.turn('t2', { mail: [second] }, [{ says: 'One link is broken.' }])
    await chat.ended('t2')
    expect(chat.row(second).state).toBe('told')
    // What was said of the menu told nobody of the paper.
    expect(chat.row(first).state).toBe('asked')
    await chat.turn('t3', { mail: [chat.asks()[0]!.id] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t3')
    expect(await chat.posted()).toMatchObject([{ messageId: first }])
  })

  it('leaves the one a reply to both did not tell to be asked for', async () => {
    const paper = chat.report(chat.startWorker('Check the paper', 'request-1'), PAPER)
    const menu = chat.report(chat.startWorker('Check the menu', 'request-2'), MENU)
    await chat.turn('t1', { mail: [paper, menu] }, [
      { tells: [menu] },
      { says: 'The lunch menu has a broken link.' }
    ])
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(menu).state).toBe('told')
    expect(chat.row(paper).state).toBe('asked')
    expect(chat.asks()[0]!.body).toContain('"Check the paper"')
    expect(chat.asks()[0]!.body).not.toContain('menu')
    // Looked at again by itself, the same reply still told nobody of the paper.
    await chat.later(MINUTE)
    expect(chat.row(paper).state).toBe('asked')
  })

  it.each([
    ['in the words of both reports', `${PAPER.body} ${MENU.body}`],
    ['that is about neither', 'Both are fine, nothing to do.'],
    ['in another language', '午餐菜单上有一个链接坏了。']
  ])('are both asked for after a reply %s, when its bot named none', async (_, says) => {
    const paper = chat.report(chat.startWorker('Check the paper'), PAPER)
    const menu = chat.report(chat.startWorker('Check the menu'), MENU)
    await chat.turn('t1', { mail: [paper, menu] }, [{ says }])
    expect(await chat.ended('t1')).toBe(true)
    expect([chat.row(paper).state, chat.row(menu).state]).toEqual(['asked', 'asked'])
    expect(chat.asks()).toHaveLength(1)
    expect(chat.asks()[0]!.body).toContain(
      `"Check the paper" (report ${paper}), "Check the menu" (report ${menu})`
    )

    // The one its bot names is told; the other reaches its owner as it came.
    await chat.turn('t2', { mail: [chat.asks()[0]!.id] }, [
      { tells: [paper] },
      { says: '4.2 节和 5.1 节超出页数。' }
    ])
    expect(await chat.ended('t2')).toBe(true)
    expect([chat.row(paper).state, chat.row(menu).state]).toEqual(['told', 'posted'])
    expect(await chat.posted()).toMatchObject([{ messageId: menu }])
  })
})

describe('reports of one request', () => {
  it('are asked for together once the last is in', async () => {
    const paper = chat.startWorker('Check the paper', 'request-1')
    const figures = chat.startWorker('Check the figures', 'request-1')
    const first = chat.report(paper, PAPER)
    await chat.turn('t1', { mail: [first] }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t1')).toBe(false)
    expect(chat.row(first).state).toBe('waiting')
    const second = chat.report(figures, FIGURES)
    await chat.turn('t2', { mail: [second] }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t2')).toBe(true)
    expect(chat.asks()).toHaveLength(1)
    expect(chat.asks()[0]!.body).toContain(
      `"Check the paper" (report ${first}), "Check the figures" (report ${second})`
    )
  })

  it('are not told by the reply at the end when it was only given the last', async () => {
    const paper = chat.startWorker('Check the paper', 'request-1')
    const figures = chat.startWorker('Check the figures', 'request-1')
    const first = chat.report(paper, PAPER)
    await chat.turn('t1', { mail: [first] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    const second = chat.report(figures, FIGURES)
    await chat.turn('t2', { mail: [second] }, [
      { tells: [second] },
      { says: 'Figure 3 is blurred.' }
    ])
    expect(await chat.ended('t2')).toBe(true)
    expect(chat.row(second).state).toBe('told')
    expect(chat.row(first).state).toBe('asked')
    await chat.turn('t3', { mail: [chat.asks()[0]!.id] }, [
      { says: 'Sections 4.2 and 5.1 are long.' }
    ])
    await chat.ended('t3')
    expect(chat.row(first).state).toBe('told')
  })

  it('are not told by a reply from before they were in, whatever that one said', async () => {
    const paper = chat.startWorker('Check the paper', 'request-1')
    const figures = chat.startWorker('Check the figures', 'request-1')
    const citations = chat.startWorker('Check the citations', 'request-1')
    const first = chat.report(paper, PAPER)
    await chat.turn('t1', { mail: [first] }, [
      {
        says: 'Sections 4.2 and 5.1 of the paper are too long. The figures are still being checked.'
      }
    ])
    await chat.ended('t1')
    expect(chat.row(first).state).toBe('told')

    const second = chat.report(figures, FIGURES)
    await chat.turn('t2', { mail: [second] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t2')
    expect(chat.row(second)).toMatchObject({ state: 'waiting', settled_at: null })
    // Nor at the next look, which reads that first reply again.
    await chat.later(REPORT_RELOOK_MS)
    expect(chat.row(second).state).toBe('waiting')

    const third = chat.report(citations, CITATIONS)
    await chat.turn('t3', { mail: [third] }, [
      { tells: [second, third] },
      { says: 'All citations resolve, and one of the figures is blurred.' }
    ])
    expect(await chat.ended('t3')).toBe(false)
    expect([second, third].map((id) => chat.row(id).state)).toEqual(['told', 'told'])
  })

  it('are not told by words their owner asked with, in the turn that sums up', async () => {
    const figures = chat.startWorker('Check the figures', 'request-1')
    const citations = chat.startWorker('Check the citations', 'request-1')
    const first = chat.report(figures, FIGURES)
    await chat.turn('t1', { mail: [first] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    const second = chat.report(citations, CITATIONS)
    await chat.turn('t2', { owner: 'Any news on the figures?' }, [
      { mail: [second] },
      { tells: [second] },
      { says: 'All citations resolve. I will get to the figures next.' }
    ])
    expect(await chat.ended('t2')).toBe(true)
    expect(chat.row(second).state).toBe('told')
    expect(chat.row(first).state).toBe('asked')
  })

  it.each([
    ['was read only after it', true],
    ['is not known to have been read', false]
  ])('are not told by a reply when their mail %s', async (_, isRead) => {
    const paper = chat.startWorker('Check the paper', 'request-1')
    const figures = chat.startWorker('Check the figures', 'request-1')
    chat.startWorker('Check the citations', 'request-1')
    const second = chat.report(figures, FIGURES)
    // It joined a turn whose agent never got to it.
    await chat.turn('t1', { owner: 'What time is lunch?' }, [
      { says: 'At noon.' },
      { mail: [second], unread: true }
    ])
    await chat.ended('t1')
    const first = chat.report(paper, PAPER)
    await chat.turn('t2', { mail: [first] }, [
      { says: 'The paper has two long sections. The figures are still being checked.' },
      ...(isRead ? [{ reads: [second] }] : [])
    ])
    await chat.ended('t2')
    expect(chat.row(first).state).toBe('told')
    expect(chat.row(second)).toMatchObject({ state: 'waiting', silent_at: expect.any(Number) })
  })

  it('may be told at the end when the reply of their own turn told only of another', async () => {
    const paper = chat.report(chat.startWorker('Check the paper', 'request-1'), PAPER)
    const figures = chat.report(chat.startWorker('Check the figures', 'request-1'), FIGURES)
    const citations = chat.startWorker('Check the citations', 'request-1')
    await chat.turn('t1', { mail: [paper, figures] }, [
      { tells: [paper] },
      { says: 'Sections 4.2 and 5.1 are long.' }
    ])
    await chat.ended('t1')
    expect([paper, figures].map((id) => chat.row(id).state)).toEqual(['told', 'waiting'])
    const last = chat.report(citations, CITATIONS)
    await chat.turn('t2', { mail: [last] }, [
      { tells: [figures, last] },
      { says: 'All citations resolve, and one of the figures is blurred.' }
    ])
    expect(await chat.ended('t2')).toBe(false)
    expect([figures, last].map((id) => chat.row(id).state)).toEqual(['told', 'told'])
  })

  it('are told by the turn that carries on the one that kept them back', async () => {
    const figures = chat.report(chat.startWorker('Check the figures', 'request-1'), FIGURES)
    chat.startWorker('Check the citations', 'request-1')
    await chat.turn('t1', { mail: [figures] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    expect(chat.row(figures).silent_at).not.toBeNull()
    const lunch = chat.report(chat.startWorker('Check the menu', 'request-1'), MENU)
    await chat.turn('t2', { owner: AGENT_SESSION_RESTART_CONTINUATION_MESSAGE }, [
      { mail: [lunch] },
      { tells: [figures, lunch] },
      { says: 'Figure 3 is blurred, and the lunch menu has a broken link.' }
    ])
    expect(await chat.ended('t2')).toBe(false)
    expect([figures, lunch].map((id) => chat.row(id).state)).toEqual(['told', 'told'])
  })

  it('are not told by a reply about one that is gone by the time it is read', async () => {
    const paper = chat.startWorker('Check the paper', 'request-1')
    const citations = chat.startWorker('Check the citations', 'request-1')
    const first = chat.report(paper, PAPER)
    await chat.turn('t1', { mail: [first] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    const second = chat.report(citations, CITATIONS)
    await chat.turn('t2', { mail: [second] }, [{ says: 'All good here.' }])
    chat.db.db.prepare('DELETE FROM messages WHERE id = ?').run(second)
    expect(await chat.ended('t2')).toBe(true)
    expect(chat.row(first).state).toBe('asked')
  })

  it.each(['failed', 'completed'])(
    'stop waiting for a worker that ended (%s) without a report',
    async (status) => {
      const paper = chat.startWorker('Check the paper', 'request-1')
      const figures = chat.startWorker('Check the figures', 'request-1')
      const mail = chat.report(paper, PAPER)
      await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
      await chat.ended('t1')
      expect(await chat.later(REPORT_RELOOK_MS)).toBe(false)
      chat.settle(figures, status)
      expect(await chat.later(REPORT_RELOOK_MS)).toBe(true)
      expect(chat.asks()[0]!.body).toContain('"Check the paper"')
    }
  )

  it('are never held past half an hour', async () => {
    const paper = chat.startWorker('Check the paper', 'request-1')
    chat.startWorker('Check the figures', 'request-1')
    const mail = chat.report(paper, PAPER)
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    const silentAt = chat.row(mail).silent_at!
    while (Date.now() + REPORT_RELOOK_MS < silentAt + REPORT_HELD_MS) {
      expect(await chat.later(REPORT_RELOOK_MS)).toBe(false)
    }
    expect(chat.row(mail).due_at).toBe(silentAt + REPORT_HELD_MS)
    expect(await chat.later(REPORT_RELOOK_MS)).toBe(true)
  })
})

describe('turns about something else', () => {
  async function held(): Promise<string> {
    const paper = chat.startWorker('Check the paper', 'request-1')
    chat.startWorker('Check the figures', 'request-1')
    const mail = chat.report(paper, PAPER)
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    return mail
  }

  it('leave an untold report untold when they are answered', async () => {
    const mail = await held()
    await chat.turn('t2', { owner: 'What time is lunch?' }, [{ says: 'At noon.' }])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.row(mail)).toMatchObject({ state: 'waiting', settled_at: null })
  })

  it('never ask for an older report when they end in silence', async () => {
    const mail = await held()
    const { due_at: due } = chat.row(mail)
    chat.settle(chat.db.listDispatchIdsCreatedBySession(REPORT_CHAT, 5)[0]!, 'failed')
    await chat.turn('t2', { owner: 'Thanks!' }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.asks()).toEqual([])
    // Its own time brings it back.
    expect(chat.row(mail).due_at).toBe(due)
    expect(await chat.later(REPORT_RELOOK_MS)).toBe(true)
  })

  it('tell of a report that joined them only when its bot says so', async () => {
    const paper = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { owner: 'What time is lunch?' }, [
      { mail: [paper] },
      { says: 'At noon.' }
    ])
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(paper).state).toBe('asked')

    const menu = chat.report(chat.startWorker('Check the menu'), MENU)
    await chat.turn('t2', { owner: 'What time is lunch?' }, [
      { mail: [menu] },
      { tells: [menu] },
      { says: 'At noon. The menu check is back too: one broken link.' }
    ])
    await chat.ended('t2')
    expect(chat.row(menu).state).toBe('told')

    // Its own words in the reply prove nothing either: its owner asked something else.
    const talk = chat.report(chat.startWorker('Check the talk'), PAPER)
    await chat.turn('t3', { owner: 'How long may a section be?' }, [
      { mail: [talk] },
      { says: 'Two pages. Two sections are over length: 4.2 and 5.1.' }
    ])
    expect(await chat.ended('t3')).toBe(true)
    expect(chat.row(talk).state).toBe('asked')
  })
})

describe('a report that joined a turn already running', () => {
  it.each([
    ['said nothing', []],
    ['had only said what it was doing', [{ says: 'Checking on the paper now.' }]]
  ])('is asked for when the turn %s', async (_, before) => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { owner: 'How is the paper?' }, [...before, { mail: [mail] }])
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(mail).state).toBe('asked')
  })

  it('is not told by what the turn said before its agent read it, nor is an ask for it', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    const reading = (id: string) => [
      { mail: [id], unread: true as const },
      { says: 'The paper is still being checked.' },
      { reads: [id] }
    ]
    await chat.turn('t1', { owner: 'What time is lunch?' }, reading(mail))
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(mail).state).toBe('asked')

    await chat.turn('t2', { owner: 'What time is lunch?' }, reading(chat.asks()[0]!.id))
    expect(await chat.ended('t2')).toBe(true)
    expect(chat.row(mail).state).toBe('posted')
  })

  it('is told by what the turn says after it', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { owner: 'How is the paper?' }, [
      { says: 'Checking on it now.' },
      { mail: [mail] },
      { tells: [mail] },
      { says: 'Sections 4.2 and 5.1 are over length.' }
    ])
    expect(await chat.ended('t1')).toBe(false)
    expect(chat.row(mail).state).toBe('told')
  })

  it('is told by what the turn says once its agent read the ask for it', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    const ask = chat.asks()[0]!.id
    await chat.turn('t2', { owner: 'What time is lunch?' }, [
      { mail: [ask], unread: true },
      { says: 'Lunch is at noon.' },
      { reads: [ask] },
      { tells: [mail] },
      { says: 'Sections 4.2 and 5.1 are over length.' }
    ])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.row(mail).state).toBe('told')
  })

  it('is told by any reply of the turn that started its worker and waited for it', async () => {
    const waiting = await chat.turn('t1', { owner: 'Check the paper' }, [], null)
    const mail = chat.report(chat.startWorker('Check the paper', waiting.itemId), PAPER)
    // The agent read it with a command, so the chat shows no mail of its own.
    chat.take([mail])
    await waiting.finish([{ says: 'All good but the length.' }])
    expect(await chat.ended('t1')).toBe(false)
    expect(chat.row(mail).state).toBe('told')
  })
})

describe('a turn that went on by itself', () => {
  it('carries its report to the turn that follows, whose reply tells it', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    // Its own work goes on, so only its reply is final and its end is never told.
    await chat.ended('t1', { held: true })
    expect(chat.row(mail).state).toBe('waiting')
    await chat.turn('t2', null, [{ says: 'Two sections are over length.' }])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.row(mail).state).toBe('told')
  })

  it('is asked for once the turn that follows ends in silence too', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1', { held: true })
    await chat.turn('t2', null, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t2')).toBe(true)
    expect(chat.row(mail).state).toBe('asked')
  })

  it('is asked for by its own time when its owner asked something else instead', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1', { held: true })
    await chat.turn('t2', { owner: 'What time is lunch?' }, [{ says: 'At noon.' }])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.row(mail).state).toBe('waiting')
    expect(await chat.later(REPORT_RELOOK_MS)).toBe(true)
    expect(chat.row(mail).state).toBe('asked')
  })
})

describe('a turn cut short', () => {
  const CRASHED = { state: 'interrupted' } as const

  it('is asked for when the app died after it read the report', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { mail: [mail] }, [{ says: 'Two sect' }], CRASHED)
    expect(await chat.later(10 * MINUTE)).toBe(true)
    expect(chat.row(mail).state).toBe('asked')
  })

  it('is told by the reply its restart brought', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { mail: [mail] }, [], CRASHED)
    await chat.turn('t2', { owner: AGENT_SESSION_RESTART_CONTINUATION_MESSAGE }, [
      { says: 'It is all done.' }
    ])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.row(mail).state).toBe('told')
  })

  it('is posted when the ask was read and its turn died', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { mail: [mail] })
    await chat.ended('t1')
    await chat.turn('t2', { mail: [chat.asks()[0]!.id] }, [], CRASHED)
    expect(chat.row(mail).state).toBe('asked')
    expect(await chat.later(BOT_REPORT_ASK_WAIT_MS)).toBe(true)
    expect(await chat.posted()).toHaveLength(1)
  })

  it.each([
    ['before it said a word', []],
    ['in the middle of telling it', [{ says: 'Sections 4.2 and 5.1 are' }]]
  ])('is posted, and starts no other turn, when its owner stopped it %s', async (_, said) => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { mail: [mail] }, said, { state: 'interrupted', outcome: 'cancellation' })
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(mail).state).toBe('posted')
    expect(await chat.posted()).toHaveLength(1)
    expect(chat.asks()).toEqual([])
  })
})

describe('a report no turn deals with', () => {
  it('is posted when nobody took its mail', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    expect(await chat.later(10 * MINUTE - 10)).toBe(false)
    expect(await chat.later(10)).toBe(true)
    expect(await chat.posted()).toMatchObject([{ messageId: mail }])
    expect(chat.asks()).toEqual([])
  })

  it('was read only by an agent that took its mail, never by Knotport or whoever dropped it', () => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    chat.db.markAsRead([mail], { kind: 'dropped', why: 'unpaired' })
    chat.db.markAsRead([mail], { kind: 'knotport' })
    expect(chat.row(mail).read_at).toBeNull()
    chat.db.markAsRead([mail], { kind: 'session', sessionId: REPORT_CHAT })
    expect(chat.row(mail).read_at).toBe(Date.now())
  })

  it('waits for a turn that still runs, but not for ever', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    const running = await chat.turn('t1', { mail: [mail] }, [], null)
    expect(await chat.later(10 * MINUTE)).toBe(false)
    expect(chat.row(mail).due_at).toBe(Date.now() + REPORT_RELOOK_MS)
    expect(await chat.later(REPORT_OVERDUE_MS)).toBe(true)
    expect(await chat.posted()).toHaveLength(1)
    await running.finish([{ says: 'NO_REPLY' }])
    expect(await chat.ended('t1')).toBe(false)
    expect(chat.asks()).toEqual([])
  })
})

it('waits for the work a silent turn left running, though the turn itself is over', async () => {
  const mail = chat.report(chat.startWorker('Check the paper'))
  await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
  await chat.ended('t1', { held: true })
  const status = vi.spyOn(chat.rig.host, 'readStatusSummary')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a look reads only the status.
  status.mockReturnValue({ status: 'working' } as ReturnType<
    typeof chat.rig.host.readStatusSummary
  >)
  vi.setSystemTime(Date.now() + REPORT_RELOOK_MS)
  const look = () => backUpWorkerReports(chat.runtime, chat.chat, { on: 'due' })
  expect(await look()).toBe(false)
  expect(chat.row(mail)).toMatchObject({ state: 'waiting', due_at: Date.now() + REPORT_RELOOK_MS })
  status.mockRestore()
  expect(await chat.later(REPORT_RELOOK_MS)).toBe(true)
})

describe('a report its owner is not waiting for', () => {
  it('is no concern of the chat when it belongs to someone else', async () => {
    const connector = chat.report(
      chat.startWorker('Answer the thread', undefined, {
        kind: 'session',
        knotportSessionId: REPORT_CHAT,
        turnSource: 'connector'
      })
    )
    const elsewhere = chat.report(
      chat.startWorker('Other chat', undefined, { kind: 'session', knotportSessionId: OTHER_CHAT })
    )
    const status = chat.report(chat.startWorker('Halfway'), { type: 'status' })
    await chat.turn('t1', { mail: [connector, elsewhere, status] }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t1')).toBe(false)
    expect(await chat.later(REPORT_OVERDUE_MS)).toBe(false)
    expect(chat.asks()).toEqual([])
    expect(chat.row(elsewhere).state).toBe('waiting')
    expect(() => chat.row(connector)).toThrow()
    expect(() => chat.row(status)).toThrow()
  })

  it('is dropped in a chat an automation opened, or one with other people in it', async () => {
    chat.db.recordBotConversationActsFor(REPORT_CHAT, {
      actsFor: [],
      triggeredBy: { source: 'schedule' }
    })
    const mail = chat.report(chat.startWorker('Check the paper'))
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t1')).toBe(false)
    expect(chat.row(mail).state).toBe('dropped')
  })

  it('is only a call for help while its worker goes on', async () => {
    const worker = chat.startWorker('Check the paper')
    const help = chat.report(worker, { type: 'escalation' })
    chat.settle(worker, 'dispatched')
    await chat.turn('t1', { mail: [help] }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t1')).toBe(false)
    expect(chat.row(help).state).toBe('dropped')

    const gaveUp = chat.report(worker, { type: 'escalation' })
    await chat.turn('t2', { mail: [gaveUp] }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t2')).toBe(true)
  })

  it('waits while bots are off', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'))
    chat.state.enabled = false
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t1')).toBe(false)
    expect(await chat.later(REPORT_OVERDUE_MS)).toBe(false)
    expect(chat.row(mail).state).toBe('waiting')
    chat.state.enabled = true
    expect(await chat.later(REPORT_OVERDUE_MS)).toBe(true)
  })
})
