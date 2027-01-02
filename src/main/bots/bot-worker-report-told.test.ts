// A bot names the reports its reply tells, and only a reply its owner could read makes that so. Each case plays
// a chat's turns into its real journal and reads what its reports came to.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SESSION_RESTART_CONTINUATION_MESSAGE } from '../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { otherMailReadSince } from '../runtime/orchestration/db/bot-requests/owner-report-other-mail'
import {
  moveOwnerWorkerReport,
  recordOwnerReportTellings
} from '../runtime/orchestration/db/bot-requests/owner-worker-reports'
import { REPORT_HELD_MS, REPORT_OVERDUE_MS, REPORT_RELOOK_MS } from './bot-worker-report-backstop'
import { BOT_REPORT_ASK_WAIT_MS } from './bot-worker-report-delivery'
import {
  OTHER_CHAT,
  openReportChat,
  REPORT_CHAT,
  type ReportChatFixture
} from './bot-worker-report.test-fixture'

const MINUTE = 60_000
const PAPER = { subject: 'Paper checked', body: 'Two sections are over length: 4.2 and 5.1.' }
const MENU = { subject: 'Menu checked', body: 'The lunch menu has one broken link.' }
const AUTH = {
  subject: 'Token refresh fixed',
  body: 'The auth token refresh now retries three times before it signs the user out.'
}
const BILLING = {
  subject: 'Billing page polished',
  body: 'Invoice columns line up and the total no longer overlaps.'
}

let chat: ReportChatFixture
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  chat = await openReportChat()
})
afterEach(async () => {
  await chat.close()
  vi.useRealTimers()
})

describe('a report its bot said it told', () => {
  it('is told apart by what the bot named, in whatever language it replies', async () => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    const billing = chat.report(chat.startWorker('Polish the billing page'), BILLING)
    await chat.turn('t1', { mail: [auth, billing] }, [
      { tells: [auth] },
      { says: '认证那边做完了：令牌刷新现在会重试三次。' }
    ])
    expect(await chat.ended('t1')).toBe(true)
    expect([chat.row(auth).state, chat.row(billing).state]).toEqual(['told', 'asked'])
    expect(chat.asks()).toHaveLength(1)
    expect(chat.asks()[0]!.body).toContain(billing)
    expect(chat.asks()[0]!.body).not.toContain(auth)
  })

  it('is told with another by one reply that names both', async () => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    const billing = chat.report(chat.startWorker('Polish the billing page'), BILLING)
    await chat.turn('t1', { mail: [auth, billing] }, [
      { tells: [auth, billing] },
      { says: '两件事都做完了。' }
    ])
    expect(await chat.ended('t1')).toBe(false)
    expect([chat.row(auth).state, chat.row(billing).state]).toEqual(['told', 'told'])
    expect(chat.asks()).toEqual([])
  })

  it.each([
    ['the turn ended in silence', { says: 'NO_REPLY' }, undefined],
    ['the turn failed', { says: 'API Error: overloaded' }, 'failure'],
    ['the app died before the reply was whole', { says: 'Sections 4.2' }, 'crash']
  ] as const)('is not taken as told when %s', async (_, said, how) => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn(
      't1',
      { mail: [mail] },
      [{ tells: [mail] }, said],
      how === 'failure'
        ? { state: 'completed', outcome: 'failure' }
        : how === 'crash'
          ? { state: 'interrupted' }
          : undefined
    )
    expect(await chat.later(10 * MINUTE)).toBe(true)
    expect(chat.row(mail).state).toBe('asked')
  })

  it('is told when its bot names it only once asked, in a turn with nothing more to say', async () => {
    const paper = chat.report(chat.startWorker('Check the paper'), PAPER)
    const menu = chat.report(chat.startWorker('Check the menu'), MENU)
    await chat.turn('t1', { mail: [paper, menu] }, [
      { says: 'The paper is long, the menu broken.' }
    ])
    await chat.ended('t1')
    expect([chat.row(paper).state, chat.row(menu).state]).toEqual(['asked', 'asked'])
    await chat.turn('t2', { mail: [chat.asks()[0]!.id] }, [
      { tells: [paper, menu] },
      { says: 'NO_REPLY' }
    ])
    expect(await chat.ended('t2')).toBe(false)
    expect([chat.row(paper).state, chat.row(menu).state]).toEqual(['told', 'told'])
    expect(await chat.posted()).toEqual([])
  })

  it('is posted when the turn that was to tell it died, whatever an earlier reply said', async () => {
    const paper = chat.report(chat.startWorker('Check the paper'), PAPER)
    const menu = chat.report(chat.startWorker('Check the menu'), MENU)
    await chat.turn('t1', { mail: [paper, menu] }, [{ says: 'Both are back. One moment.' }])
    await chat.ended('t1')
    await chat.turn('t2', { mail: [chat.asks()[0]!.id] }, [{ tells: [paper, menu] }], {
      state: 'interrupted'
    })
    expect(await chat.later(BOT_REPORT_ASK_WAIT_MS)).toBe(true)
    expect([chat.row(paper).state, chat.row(menu).state]).toEqual(['posted', 'posted'])
  })

  it('is posted when its bot names it once asked, but never gave a reply', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { mail: [mail] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    await chat.turn('t2', { mail: [chat.asks()[0]!.id] }, [{ tells: [mail] }, { says: 'NO_REPLY' }])
    expect(await chat.ended('t2')).toBe(true)
    expect(chat.row(mail).state).toBe('posted')
  })

  it('is told by the reply of the turn that carried on after a restart', async () => {
    const paper = chat.report(chat.startWorker('Check the paper'), PAPER)
    const menu = chat.report(chat.startWorker('Check the menu'), MENU)
    await chat.turn('t1', { mail: [paper, menu] }, [{ tells: [paper] }], { state: 'interrupted' })
    await chat.turn('t2', { owner: AGENT_SESSION_RESTART_CONTINUATION_MESSAGE }, [
      { says: 'Sections 4.2 and 5.1 are over length.' }
    ])
    expect(await chat.ended('t2')).toBe(true)
    expect([chat.row(paper).state, chat.row(menu).state]).toEqual(['told', 'asked'])
  })

  it('is left as it came once Knotport posted it', async () => {
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.later(10 * MINUTE)
    expect(chat.row(mail).state).toBe('posted')
    await chat.turn('t1', { mail: [mail] }, [{ tells: [mail] }, { says: 'It is long.' }])
    await chat.ended('t1')
    expect(chat.row(mail).state).toBe('posted')
  })

  it('goes by when its bot said so if the host did not know which turn ran', async () => {
    const paper = chat.report(chat.startWorker('Check the paper'), PAPER)
    const menu = chat.report(chat.startWorker('Check the menu'), MENU)
    await chat.turn('t1', { mail: [paper, menu] }, [
      { tells: [paper], turnUnknown: true },
      { says: 'Sections 4.2 and 5.1 are over length.' }
    ])
    expect(await chat.ended('t1')).toBe(true)
    expect([chat.row(paper).state, chat.row(menu).state]).toEqual(['told', 'asked'])
  })

  it('never borrows the reply of a later turn that named another', async () => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    const billing = chat.report(chat.startWorker('Polish the billing page'), BILLING)
    await chat.turn('t1', { mail: [auth, billing] }, [{ tells: [auth] }, { says: 'NO_REPLY' }])
    expect(await chat.ended('t1')).toBe(true)
    expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['asked', 'asked'])
    await chat.turn('t2', { mail: [chat.asks()[0]!.id] }, [
      { tells: [billing] },
      { says: '账单页面已经整理好了。' }
    ])
    expect(await chat.ended('t2')).toBe(true)
    expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['posted', 'told'])
    expect(await chat.posted()).toMatchObject([{ messageId: auth }])
  })

  it('never borrows the reply of a turn that went on by itself and named another', async () => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    const billing = chat.report(chat.startWorker('Polish the billing page'), BILLING)
    await chat.turn('t1', { mail: [auth, billing] }, [{ tells: [auth] }, { says: 'NO_REPLY' }])
    await chat.ended('t1', { held: true })
    await chat.turn('t2', null, [{ tells: [billing] }, { says: '账单页面已经整理好了。' }])
    expect(await chat.ended('t2')).toBe(true)
    expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['asked', 'told'])
  })

  it.each([
    ['its owner asked something new', { owner: 'What time is lunch?' }],
    ['another worker asked something', 'question' as const]
  ])('never borrows the reply of a turn that went on by itself once %s', async (_, joined) => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    await chat.turn('t1', { mail: [auth] }, [{ tells: [auth] }, { says: 'NO_REPLY' }])
    await chat.ended('t1', { held: true })
    await chat.turn('t2', null, [
      joined === 'question'
        ? { mail: [chat.report(chat.startWorker('Check the menu'), { type: joined })] }
        : joined,
      { says: 'At noon.' }
    ])
    expect(await chat.ended('t2')).toBe(true)
    expect(chat.row(auth).state).toBe('asked')
    await chat.turn('t3', { mail: [chat.asks()[0]!.id] }, [{ says: 'NO_REPLY' }])
    expect(await chat.ended('t3')).toBe(true)
    expect(await chat.posted()).toMatchObject([{ messageId: auth }])
  })

  it.each(['in that turn', 'before it, by work left running'])(
    'never borrows the reply of a turn that went on by itself with a report read %s',
    async (when) => {
      const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
      await chat.turn('t1', { mail: [auth] }, [{ tells: [auth] }, { says: 'NO_REPLY' }])
      await chat.ended('t1', { held: true })
      const billing = chat.report(chat.startWorker('Polish the billing page'), BILLING)
      vi.setSystemTime(Date.now() + 1000)
      if (when !== 'in that turn') {
        chat.take([billing])
        vi.setSystemTime(Date.now() + 1000)
      }
      // The chat shows nothing of the mail itself.
      await chat.turn('t2', null, [
        { runs: 'knotport orchestration check' },
        ...(when === 'in that turn' ? [{ reads: [billing] }] : []),
        { says: '账单页面已经整理好了。' }
      ])
      expect(await chat.ended('t2')).toBe(true)
      expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['asked', 'asked'])
      await chat.turn('t3', { mail: [chat.asks()[0]!.id] }, [
        { tells: [billing] },
        { says: 'NO_REPLY' }
      ])
      expect(await chat.ended('t3')).toBe(true)
      expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['posted', 'told'])
      expect(await chat.posted()).toMatchObject([{ messageId: auth }])
    }
  )

  it.each([true, false])(
    'never borrows the reply of a turn that read a question by command (named before: %s)',
    async (named) => {
      const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
      await chat.turn('t1', { mail: [auth] }, [
        ...(named ? [{ tells: [auth] }] : []),
        { says: 'NO_REPLY' }
      ])
      await chat.ended('t1', { held: true })
      const question = chat.report(chat.startWorker('Check the menu'), { type: 'question' })
      await chat.turn('t2', null, [{ reads: [question] }, { says: 'Use the blue one.' }])
      await chat.restart()
      expect(await chat.ended('t2')).toBe(true)
      expect(chat.row(auth).state).toBe('asked')
    }
  )

  it('is told by a turn that went on by itself while another chat read its own mail', async () => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    await chat.turn('t1', { mail: [auth] }, [{ tells: [auth] }, { says: 'NO_REPLY' }])
    await chat.ended('t1', { held: true })
    const question = chat.report(chat.startWorker('Check the menu'), { type: 'question' })
    vi.setSystemTime(Date.now() + 1000)
    chat.db.markAsRead([question], { kind: 'session', sessionId: OTHER_CHAT })
    vi.setSystemTime(Date.now() + 1000)
    await chat.turn('t2', null, [{ says: '认证做完了。' }])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.row(auth).state).toBe('told')
  })

  it('is told by a turn that went on by itself after one whose mail was marked read late', async () => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    const question = chat.report(chat.startWorker('Check the menu'), { type: 'question' })
    await chat.turn('t1', { mail: [auth, question] }, [{ tells: [auth] }, { says: 'NO_REPLY' }])
    await chat.ended('t1', { held: true })
    vi.setSystemTime(Date.now() + 1000)
    // The chat shows that mail in the first turn, whenever it was marked.
    chat.db.db.prepare('UPDATE owner_report_other_mail SET read_at = ?').run(Date.now())
    vi.setSystemTime(Date.now() + 1000)
    await chat.turn('t2', null, [{ says: '认证做完了。' }])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.row(auth).state).toBe('told')
  })

  it('is posted when it was read between turns and its owner opened the next', async () => {
    await chat.turn('t1', { owner: 'Hello' }, [{ says: 'Hi.' }])
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    vi.setSystemTime(Date.now() + 1000)
    chat.take([mail])
    vi.setSystemTime(Date.now() + 1000)
    await chat.turn('t2', { owner: 'What time is lunch?' }, [{ says: 'At noon.' }])
    await chat.ended('t2')
    expect(await chat.later(10 * MINUTE)).toBe(true)
    // No turn is known to have it, so its bot can't be asked.
    expect(chat.asks()).toEqual([])
    expect(await chat.posted()).toMatchObject([{ messageId: mail }])
  })

  it('is told by a turn that went on by itself and named it once more after a new question', async () => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    await chat.turn('t1', { mail: [auth] }, [{ tells: [auth] }, { says: 'NO_REPLY' }])
    await chat.ended('t1', { held: true })
    await chat.turn('t2', null, [
      { owner: 'What time is lunch?' },
      { tells: [auth] },
      { says: 'At noon. The token refresh now retries three times.' }
    ])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.row(auth).state).toBe('told')
  })

  it('is told by a turn that went on by itself with nothing new to answer', async () => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    const billing = chat.report(chat.startWorker('Polish the billing page'), BILLING)
    await chat.turn('t1', { mail: [auth, billing] }, [{ tells: [auth] }, { says: 'NO_REPLY' }])
    await chat.ended('t1', { held: true })
    await chat.turn('t2', null, [{ says: '认证做完了。' }])
    expect(await chat.ended('t2')).toBe(true)
    expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['told', 'asked'])
  })

  it('may be named without a word only in the turn that was asked for it', async () => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    const billing = chat.report(chat.startWorker('Polish the billing page'), BILLING)
    await chat.turn('t1', { mail: [auth, billing] }, [{ says: 'Both are back. One moment.' }])
    await chat.ended('t1', { held: true })
    await chat.turn('t2', null, [{ tells: [auth] }, { says: 'NO_REPLY' }])
    expect(await chat.ended('t2')).toBe(true)
    expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['asked', 'asked'])
    await chat.turn('t3', { mail: [chat.asks()[0]!.id] }, [
      { tells: [billing] },
      { says: '账单页面已经整理好了。' }
    ])
    await chat.ended('t3')
    expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['posted', 'told'])
  })

  it('leaves the other one it read by command untold, at every look', async () => {
    const waiting = await chat.turn('t1', { owner: 'Fix auth and billing' }, [], null)
    const auth = chat.report(chat.startWorker('Fix the token refresh', waiting.itemId), AUTH)
    const billing = chat.report(
      chat.startWorker('Polish the billing page', waiting.itemId),
      BILLING
    )
    // The chat shows no mail of its own: only the time the agent took it says which turn had it.
    await waiting.finish([
      { runs: 'knotport orchestration check' },
      { reads: [auth, billing] },
      { tells: [auth] },
      { says: '认证那边做完了：令牌刷新现在会重试三次。' }
    ])
    await chat.ended('t1', { held: true })
    expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['told', 'waiting'])
    // The first report is settled by now, and still one of the two that turn had.
    await chat.restart()
    expect(await chat.later(REPORT_RELOOK_MS)).toBe(true)
    expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['told', 'asked'])
    expect(await chat.later(BOT_REPORT_ASK_WAIT_MS)).toBe(true)
    expect(await chat.posted()).toMatchObject([{ messageId: billing }])
  })

  it('leaves the other one it read by command to be asked for when the turn ends', async () => {
    const waiting = await chat.turn('t1', { owner: 'Fix auth and billing' }, [], null)
    const auth = chat.report(chat.startWorker('Fix the token refresh', waiting.itemId), AUTH)
    const billing = chat.report(
      chat.startWorker('Polish the billing page', waiting.itemId),
      BILLING
    )
    await waiting.finish([{ reads: [auth, billing] }, { tells: [auth] }, { says: '认证做完了。' }])
    expect(await chat.ended('t1')).toBe(true)
    expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['told', 'asked'])
    await chat.turn('t2', { mail: [chat.asks()[0]!.id] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t2')
    expect(await chat.posted()).toMatchObject([{ messageId: billing }])
  })

  it('leaves one it read by command untold beside one that was settled meanwhile', async () => {
    const waiting = await chat.turn('t1', { owner: 'Fix auth and billing' }, [], null)
    const auth = chat.report(chat.startWorker('Fix the token refresh', waiting.itemId), AUTH)
    chat.take([auth])
    expect(await chat.later(REPORT_OVERDUE_MS)).toBe(true)
    expect(chat.row(auth).state).toBe('posted')
    const billing = chat.report(
      chat.startWorker('Polish the billing page', waiting.itemId),
      BILLING
    )
    await waiting.finish([{ reads: [billing] }, { says: 'That one is done.' }])
    // Its bot named neither, and had both.
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(billing).state).toBe('asked')
  })

  it('is looked for in the turn that named it, whatever the clock says', async () => {
    const paper = chat.report(chat.startWorker('Check the paper'), PAPER)
    const menu = chat.report(chat.startWorker('Check the menu'), MENU)
    await chat.turn('t1', { mail: [paper, menu] }, [{ says: 'Both are back.' }])
    const duringFirst = Date.now()
    const second = await chat.turn('t2', { owner: 'Thanks!' }, [{ says: 'NO_REPLY' }])
    recordOwnerReportTellings(chat.db, [paper], second.itemId, duringFirst)
    await chat.ended('t1')
    expect([paper, menu].map((id) => chat.row(id).state)).toEqual(['asked', 'asked'])
  })

  it('leaves the one that came alone to be asked for when the reply told an earlier one', async () => {
    const auth = chat.startWorker('Fix the token refresh', 'request-1')
    const billing = chat.startWorker('Polish the billing page', 'request-1')
    const first = chat.report(auth, AUTH)
    await chat.turn('t1', { mail: [first] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    const second = chat.report(billing, BILLING)
    await chat.turn('t2', { mail: [second] }, [{ tells: [first] }, { says: '认证做完了。' }])
    expect(await chat.ended('t2')).toBe(true)
    expect([first, second].map((id) => chat.row(id).state)).toEqual(['told', 'asked'])
    expect(chat.asks()[0]!.body).not.toContain(first)
  })

  it.each([false, true])(
    'is asked for beside an earlier one of its request still held back (restarted: %s)',
    async (restarted) => {
      const auth = chat.startWorker('Fix the token refresh', 'request-1')
      const billing = chat.startWorker('Polish the billing page', 'request-1')
      const first = chat.report(auth, AUTH)
      await chat.turn('t1', { mail: [first] }, [{ says: 'NO_REPLY' }])
      await chat.ended('t1')
      expect(chat.row(first).state).toBe('waiting')
      // Long enough ago for the first turn to be out of every later look.
      vi.setSystemTime(Date.now() + 5 * MINUTE)
      const second = chat.report(billing, BILLING)
      // Nothing says which of the two this is about.
      await chat.turn('t2', { mail: [second] }, [{ says: '认证做完了。' }])
      expect(await chat.ended('t2')).toBe(true)
      expect([first, second].map((id) => chat.row(id).state)).toEqual(['asked', 'asked'])
      expect(chat.asks()).toHaveLength(1)

      // Settling the first says nothing of the second, also to a look that finds it settled.
      await chat.turn('t3', { mail: [chat.asks()[0]!.id] }, [
        { tells: [first] },
        { says: 'NO_REPLY' }
      ])
      await chat.ended('t3', { held: true })
      expect([first, second].map((id) => chat.row(id).state)).toEqual(['told', 'asked'])
      if (restarted) {
        await chat.restart()
      }
      expect(await chat.later(BOT_REPORT_ASK_WAIT_MS)).toBe(true)
      expect([first, second].map((id) => chat.row(id).state)).toEqual(['told', 'posted'])
      expect(await chat.posted()).toMatchObject([{ messageId: second }])
    }
  )

  it('is asked for when Knotport posted the one held back only while the turn ran', async () => {
    const auth = chat.startWorker('Fix the token refresh', 'request-1')
    const billing = chat.startWorker('Polish the billing page', 'request-1')
    const first = chat.report(auth, AUTH)
    await chat.turn('t1', { mail: [first] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    const second = chat.report(billing, BILLING)
    const running = await chat.turn('t2', { mail: [second] }, [], null)
    vi.setSystemTime(Date.now() + MINUTE)
    moveOwnerWorkerReport(chat.db, chat.row(first), { state: 'posted' })
    vi.setSystemTime(Date.now() + MINUTE)
    await running.finish([{ says: '认证做完了。' }])
    expect(await chat.ended('t2')).toBe(true)
    expect(chat.row(second).state).toBe('asked')
  })

  it.each([
    ['before it', ['t1', 't2']],
    ['only at the same look', ['t2']]
  ])('is told alone once the earlier one of its request was told, found %s', async (_, looks) => {
    const auth = chat.startWorker('Fix the token refresh', 'request-1')
    const billing = chat.startWorker('Polish the billing page', 'request-1')
    const first = chat.report(auth, AUTH)
    await chat.turn('t1', { mail: [first] }, [{ says: '认证做完了。' }])
    const second = chat.report(billing, BILLING)
    await chat.turn('t2', { mail: [second] }, [{ says: '账单页面已经整理好了。' }])
    vi.setSystemTime(Date.now() + MINUTE)
    for (const turn of looks) {
      expect(await chat.ended(turn)).toBe(false)
    }
    expect([first, second].map((id) => chat.row(id).state)).toEqual(['told', 'told'])
    expect(chat.asks()).toEqual([])
  })

  it('is told alone when the one before it is found told only while its turn runs', async () => {
    const auth = chat.startWorker('Fix the token refresh', 'request-1')
    const billing = chat.startWorker('Polish the billing page', 'request-1')
    const first = chat.report(auth, AUTH)
    await chat.turn('t1', { mail: [first] }, [{ says: '认证做完了。' }])
    vi.setSystemTime(Date.now() + 5 * MINUTE)
    const second = chat.report(billing, BILLING)
    const running = await chat.turn('t2', { mail: [second] }, [], null)
    vi.setSystemTime(Date.now() + 1000)
    await chat.ended('t1')
    expect(chat.row(first).state).toBe('told')
    vi.setSystemTime(Date.now() + 1000)
    await running.finish([{ says: '账单页面已经整理好了。' }])
    expect(await chat.ended('t2')).toBe(false)
    expect(chat.row(second).state).toBe('told')
  })

  it('is told alone once the earlier one of its request was posted', async () => {
    const auth = chat.startWorker('Fix the token refresh', 'request-1')
    const billing = chat.startWorker('Polish the billing page', 'request-1')
    const first = chat.report(auth, AUTH)
    await chat.turn('t1', { mail: [first] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t1')
    expect(await chat.later(REPORT_HELD_MS)).toBe(true)
    await chat.turn('t2', { mail: [chat.asks()[0]!.id] }, [{ says: 'NO_REPLY' }])
    await chat.ended('t2')
    expect(chat.row(first).state).toBe('posted')
    vi.setSystemTime(Date.now() + MINUTE)
    const second = chat.report(billing, BILLING)
    await chat.turn('t3', { mail: [second] }, [{ says: '账单页面已经整理好了。' }])
    expect(await chat.ended('t3')).toBe(false)
    expect(chat.row(second).state).toBe('told')
  })

  it('leaves a new one untold when the reply told one Knotport had posted', async () => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    await chat.later(10 * MINUTE)
    expect(chat.row(auth).state).toBe('posted')
    const billing = chat.report(chat.startWorker('Polish the billing page'), BILLING)
    await chat.turn('t1', { mail: [billing] }, [{ tells: [auth] }, { says: '认证做完了。' }])
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(billing).state).toBe('asked')
  })

  it.each([
    ['before it named one', (id: string) => [{ says: 'Looking into both.' }, { tells: [id] }]],
    [
      'before its last command',
      (id: string) => [{ tells: [id] }, { says: 'One moment.' }, { runs: 'git log' }]
    ]
  ])('is not told by words the turn said only %s', async (_, steps) => {
    const auth = chat.report(chat.startWorker('Fix the token refresh'), AUTH)
    const billing = chat.report(chat.startWorker('Polish the billing page'), BILLING)
    await chat.turn('t1', { mail: [auth, billing] }, steps(auth))
    expect(await chat.ended('t1')).toBe(true)
    expect([auth, billing].map((id) => chat.row(id).state)).toEqual(['asked', 'asked'])
  })
})

describe('the turn that started a worker and waited for it', () => {
  it.each([
    ['its owner asked something else meanwhile', { owner: 'What time is lunch?' }, 'At noon.'],
    ['its owner asked something else, whatever it says', { owner: 'And lunch?' }, PAPER.body]
  ])('does not tell the report when %s', async (_, joined, says) => {
    const waiting = await chat.turn('t1', { owner: 'Check the paper' }, [], null)
    const mail = chat.report(chat.startWorker('Check the paper', waiting.itemId), PAPER)
    await waiting.finish([joined, { mail: [mail] }, { says }])
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(mail).state).toBe('asked')
  })

  it('does not tell the report when other mail opened it', async () => {
    const question = chat.report(chat.startWorker('Check the menu'), { type: 'question' })
    const waiting = await chat.turn('t1', { mail: [question] }, [], null)
    const mail = chat.report(chat.startWorker('Check the paper', waiting.itemId), PAPER)
    await waiting.finish([{ reads: [mail] }, { says: 'Use the blue one.' }])
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(mail).state).toBe('asked')
  })

  it.each([false, true])(
    'does not tell the report when it read a question by command before it came (another chat waits: %s)',
    async (elsewhere) => {
      if (elsewhere) {
        chat.report(
          chat.startWorker('Other chat', undefined, {
            kind: 'session',
            knotportSessionId: OTHER_CHAT
          })
        )
      }
      const waiting = await chat.turn('t1', { owner: 'Check the paper' }, [], null)
      const paper = chat.startWorker('Check the paper', waiting.itemId)
      const question = chat.report(chat.startWorker('Check the menu', waiting.itemId), {
        type: 'question'
      })
      vi.setSystemTime(Date.now() + 1000)
      chat.take([question])
      const mail = chat.report(paper, PAPER)
      await waiting.finish([{ reads: [mail] }, { says: 'Use the blue one.' }])
      expect(await chat.ended('t1')).toBe(true)
      expect(chat.row(mail).state).toBe('asked')
    }
  )

  it('keeps nothing of what a chat reads while only another one waits', () => {
    const other = { kind: 'session', knotportSessionId: OTHER_CHAT } as const
    chat.report(chat.startWorker('Check the paper', undefined, other))
    chat.startWorker('Check the figures', undefined, other)
    const question = chat.report(chat.startWorker('Check the menu', undefined, other), {
      type: 'question'
    })
    chat.take([question])
    expect(otherMailReadSince(chat.db, REPORT_CHAT, 0)).toEqual([])
    expect(otherMailReadSince(chat.db, OTHER_CHAT, 0)).toEqual([])
  })

  it('does not tell the report when the other mail it came with is gone by now', async () => {
    const question = chat.report(chat.startWorker('Check the menu'), { type: 'question' })
    const mail = chat.report(chat.startWorker('Check the paper'), PAPER)
    await chat.turn('t1', { mail: [question, mail] }, [{ says: 'Use the blue one.' }])
    chat.db.db.prepare('DELETE FROM messages WHERE id = ?').run(question)
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(mail).state).toBe('asked')
  })

  it('does not tell the report when other mail joined it', async () => {
    const waiting = await chat.turn('t1', { owner: 'Check the paper' }, [], null)
    const mail = chat.report(chat.startWorker('Check the paper', waiting.itemId), PAPER)
    const question = chat.report(chat.startWorker('Check the menu'), { type: 'question' })
    await waiting.finish([{ mail: [question] }, { mail: [mail] }, { says: 'Use the blue one.' }])
    expect(await chat.ended('t1')).toBe(true)
    expect(chat.row(mail).state).toBe('asked')
  })
})
