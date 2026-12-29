import { describe, expect, it } from 'vitest'
import { makeTestBotItem } from './bot-item.test-fixture'
import { botItemQuestionView } from './bot-item-ask'
import {
  projectDecisionItem,
  projectDecisionTask,
  decisionAnswer,
  decisionOutcome
} from './bot-decision-state'
import { chatTaskCounts, chatTaskCountsText, type ChatTask } from './bot-chat-tasks'
import type { BotChatTreeChat } from './bot-chat-tree'
import type { BotItem, BotItemEvent } from './bot-items'

const data = {
  text: 'Release checks',
  ask: {
    intent: 'decision',
    questions: ['Ship now?', 'Use draft?'].map((prompt) => ({ prompt, options: [] }))
  }
}
const item = makeTestBotItem(80, { status: 'needs_you', question: botItemQuestionView('e4', data) })
const first = { uid: item.uid, askId: 'e4', open: [0, 1], lines: [0], words: 'Yes' }
const second = { ...first, lines: [1], words: 'No' }
const task: ChatTask = {
  uid: item.uid,
  number: 80,
  title: item.title,
  workerKeys: [],
  state: { kind: 'needs-you', askId: 'e4', openLines: [0, 1], questions: 2 }
}
function counts(tasks: ChatTask[]) {
  const chat: BotChatTreeChat = {
    chatId: 'release',
    title: 'Release',
    origin: 'home',
    live: 'idle',
    running: [],
    finished: [],
    runningTotal: 0,
    finishedTotal: 0,
    failedTotal: 0,
    closed: false,
    unread: false,
    lastActiveAt: 1,
    tasks
  }
  return chatTaskCounts(chat)!
}
it('keeps one task pending until the last original line is answered, in any order', () => {
  for (const [a, b] of [
    [first, second],
    [second, first]
  ] as const) {
    const partial = projectDecisionItem(item, [a, a])
    expect(partial.status).toBe('needs_you')
    expect(partial.question?.decisions?.map((line) => line.line)).toEqual(b.lines)
    expect(counts([projectDecisionTask(task, [a, a])]).needsYou).toBe(1)
    expect(projectDecisionItem(partial, [b]).status).toBe('working')
    expect(projectDecisionItem(item, [a, b]).status).toBe('working')
    expect(counts([projectDecisionTask(task, [a, b, b])])).toMatchObject({
      needsYou: 0,
      working: 1
    })
  }
})
it('ignores pending answers on a replacement, and preserves canceled separately from done', () => {
  const replacement = {
    ...item,
    version: item.version + 1,
    question: botItemQuestionView('e10', data)
  }
  expect(projectDecisionItem(replacement, [first, second])).toBe(replacement)
  for (const status of ['canceled', 'done'] as const) {
    const closed = { ...item, status, question: null }
    expect(projectDecisionItem(closed, [first, second]).status).toBe(status)
  }
})
it('pairs confirmed owner words with the targeted event after reopening', () => {
  const events: BotItemEvent[] = [
    {
      id: 'e4',
      kind: 'commented',
      actor: { kind: 'bot', botId: 'release', chatId: 'chat' },
      data,
      at: 1
    },
    {
      id: 'e5',
      kind: 'commented',
      actor: { kind: 'owner' },
      data: { text: 'Yes', answers: 'e4', questionLine: 0 },
      at: 2
    }
  ]
  expect(decisionAnswer({ ...item, status: 'working' }, events, 'e4')).toBe('Yes')
  expect(decisionAnswer(item, events, 'e7')).toBe('')
})
describe('what became of an ask', () => {
  const asked: BotItemEvent = {
    id: 'e4',
    kind: 'commented',
    actor: { kind: 'bot', botId: 'release', chatId: 'chat' },
    data,
    at: 1
  }
  const byOwner = (
    id: string,
    kind: 'commented' | 'status',
    words: BotItemEvent['data']
  ): BotItemEvent => ({ id, kind, actor: { kind: 'owner' }, data: words, at: 2 })
  const reply = (id: string, words: BotItemEvent['data']) =>
    byOwner(id, 'commented', { answers: 'e4', ...words })
  const working: BotItem = { ...item, status: 'working', question: null }
  const outcome = (events: BotItemEvent[], of = working) => decisionOutcome(of, events, 'e4')
  const yes = reply('e5', { text: 'Yes', questionLine: 0 })
  const no = reply('e6', { text: 'No', questionLine: 1 })

  it('is answered once each of its questions is', () => {
    expect(outcome([asked, yes, no])).toBe('answered')
    expect(outcome([asked, yes])).toBe('unknown')
    expect(outcome([asked])).toBe('unknown')
    expect(outcome([asked, yes, no], item)).toBe('unanswered')
  })

  it('is not answered when it was sent on with a question skipped, dismissed or replaced', () => {
    const sentOn = reply('e5', { text: 'Yes', questionLine: 0, skipped: ['Use draft?'] })
    const movedOn = byOwner('e6', 'status', { from: 'needs_you', to: 'working', cause: 'answer' })
    expect(outcome([asked, sentOn, movedOn])).toBe('unanswered')
    expect(
      outcome([
        asked,
        yes,
        byOwner('e6', 'status', { to: 'working', cause: 'dismissed', question: 'e4' })
      ])
    ).toBe('unanswered')
    expect(outcome([asked, yes, { ...asked, id: 'e7' }])).toBe('unanswered')
  })

  it('takes nothing for proof that leaves the ask itself unread', () => {
    expect(outcome([yes, no])).toBe('unknown')
    expect(outcome([reply('e5', { text: 'Yes to both' })])).toBe('unknown')
    // A reply that names no question, nor the ask, took the first open one by its place alone.
    const loose = byOwner('e6', 'commented', { text: 'The draft' })
    expect(outcome([asked, yes, loose])).toBe('unknown')
    expect(outcome([asked, yes, reply('e6', { text: 'The draft' })])).toBe('answered')
  })

  it('counts the acceptance of a delivery only when it names the ask', () => {
    const accept = (delivery?: string) =>
      byOwner('e6', 'status', { from: 'needs_you', to: 'done', cause: 'accept', delivery })
    expect(outcome([asked, accept('e4')])).toBe('answered')
    expect(outcome([asked, accept('e2')])).toBe('unknown')
    expect(outcome([asked, accept()])).toBe('unknown')
  })

  describe('asked in plain words, with no list of questions', () => {
    const plain = (text: unknown): BotItemEvent => ({ ...asked, data: { text } })
    const answer = reply('e5', { text: 'Looks good' })

    it.each([
      'Is the draft ready?',
      '**Ship now?**\n\nThe build is green, 1.5 MB smaller.',
      'Which format?\n- CSV\n- JSON',
      'Does https://notes.example.test/list?page=2 read well?',
      'Ship now\uFF1F',
      'The build is green.\nShip **now**? Thanks.'
    ])('takes any answer to the one question it asks: %j', (text) => {
      expect(outcome([plain(text)])).toBe('unknown')
      expect(outcome([plain(text), answer])).toBe('answered')
    })

    it.each([
      '1)Ship now?\n2)Use draft?',
      '1.Ship now\n2.Use draft?',
      '(1) Ship now\n(2) Use draft?',
      '**1.** Ship now\n**2.** Use draft?',
      '1\u3001Ship now\n2\u3001Use draft\uFF1F',
      'Ship now?\nUse draft?',
      'Ship now\uFF1F\nUse draft\uFF1F',
      'Ship now? Use draft?',
      'Ship https://notes.example.test/a?\nUse draft?',
      'The draft is ready.',
      'The preview opens at /report?run=42.',
      'The draft is ready.\n?',
      'The draft is ready. ?',
      'It now reads `draft?.title` first.',
      'It now returns ready ? title : null.',
      'The page called "Ready?" is live.',
      '?',
      ' \n ',
      undefined,
      7
    ])('takes no answer for all of what may be more, or nothing: %j', (text) => {
      expect(outcome([plain(text), answer])).toBe('unknown')
      const skipped = reply('e5', { text: 'Yes', skipped: ['Use draft?'] })
      expect(outcome([plain(text), skipped])).toBe('unanswered')
      const accept = byOwner('e6', 'status', { to: 'done', cause: 'accept', delivery: 'e4' })
      expect(outcome([plain(text), accept])).toBe('answered')
    })
  })

  describe('whose questions this build cannot read', () => {
    const closed: BotItem = { ...working, status: 'done' }
    const close = byOwner('e7', 'status', { from: 'needs_you', to: 'done' })
    const withAsk = (ask: unknown, text = 'Release checks'): BotItemEvent => ({
      ...asked,
      data: { text, ask }
    })
    // The second question came without its options, so the ask reads as none.
    const unread = withAsk({
      intent: 'decision',
      questions: [{ prompt: 'Ship now?', options: [] }, { prompt: 'Use draft?' }]
    })

    it('stays open to question after one reply and a close by hand', () => {
      expect(outcome([unread, yes, close], closed)).toBe('unknown')
      expect(outcome([unread, reply('e5', { text: 'Yes' }), close], closed)).toBe('unknown')
      expect(outcome([withAsk('later format'), reply('e5', { text: 'Yes' })])).toBe('unknown')
      expect(outcome([withAsk(null), reply('e5', { text: 'Yes' })])).toBe('unknown')
    })

    it('takes a reply to one question for no more than that', () => {
      const plain: BotItemEvent = { ...asked, data: { text: 'Is the draft ready?' } }
      expect(outcome([plain, yes, close], closed)).toBe('unknown')
      expect(outcome([plain, reply('e6', { text: 'Fine' }), yes])).toBe('unknown')
      const recorded = reply('e5', { text: 'Yes', decisions: [{ picks: [0] }, null] })
      expect(outcome([plain, recorded])).toBe('unknown')
    })

    it('still ends on a skip, or on the acceptance of it by name', () => {
      const skipped = reply('e5', { text: 'Yes', questionLine: 0, skipped: ['Use draft?'] })
      expect(outcome([unread, skipped, close], closed)).toBe('unanswered')
      const accept = byOwner('e6', 'status', { to: 'done', cause: 'accept', delivery: 'e4' })
      expect(outcome([unread, accept], closed)).toBe('answered')
    })
  })
})
it('names all visible counts and keeps waiting out of the decision total', () => {
  const working = projectDecisionTask(
    { ...task, uid: 'other', state: { kind: 'working', with: [] } },
    []
  )
  const waiting: ChatTask[] = Array.from({ length: 4 }, (_, index) => ({
    ...task,
    uid: String(index),
    state: { kind: 'waiting', on: null }
  }))
  expect(
    chatTaskCountsText(
      (_, fallback, v) => fallback.replace('{{count}}', String(v?.count)),
      counts([task, working, ...waiting])
    )
  ).toBe('1 needs you · 1 working · 4 waiting')
})
