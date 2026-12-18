import { expect, it } from 'vitest'
import { makeTestBotItem } from './bot-item.test-fixture'
import { botItemQuestionView } from './bot-item-ask'
import { projectDecisionItem, projectDecisionTask, decisionAnswer } from './bot-decision-state'
import { chatTaskCounts, chatTaskCountsText, type ChatTask } from './bot-chat-tasks'
import type { BotChatTreeChat } from './bot-chat-tree'
import type { BotItemEvent } from './bot-items'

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
