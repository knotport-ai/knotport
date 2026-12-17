import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseListeningDecision } from '../../../../shared/speech/listening'
import { listeningTimeline } from './listening-timeline'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { createNativeChatMessageListProjection } from '../native-chat/conversation/projection/native-chat-message-list-projection'
import { localPrompt } from './listening-coach'
import {
  appendListening,
  commitListening,
  completeListeningItem,
  reviewable,
  updateListeningThread,
  beginListening,
  changeListening,
  handleTipAction,
  useListening
} from './listening-store'

const session = {
  id: 'one',
  bot: makeTestBot({ id: 'demo' }),
  bundle: 'com.example.app',
  mic: false,
  generation: 0,
  ai: null,
  source: 'Demo microphone'
}
const tip = { reason: 'A decision is pending.', draft: 'When will we decide?' }
beforeEach(() => {
  vi.useFakeTimers()
  useListening.setState({ active: null, threads: {}, sequence: 0 })
})
afterEach(() => {
  vi.useRealTimers()
})
describe('private listening', () => {
  it('never creates a session from widget controls and only starts once', () => {
    changeListening('one', 'resume')
    expect(useListening.getState().active).toBeNull()
    beginListening(session)
    beginListening({ ...session, id: 'two' })
    expect(useListening.getState().active?.id).toBe('one')
    expect(useListening.getState().threads.two).toBeUndefined()
  })
  it('isolates delayed tips, retains unread on pause, and leaves history after stop', () => {
    beginListening(session)
    const state = useListening.getState
    const run = state().active!.run
    appendListening(run)
    appendListening(run, tip)
    appendListening(run, tip)
    changeListening('one', 'pause')
    appendListening(run, { ...tip, draft: 'stale' })
    changeListening('one', 'resume')
    const resumed = state().active!.run
    expect(resumed).not.toBe(run)
    appendListening(resumed)
    appendListening(run, { ...tip, draft: 'stale' })
    const messages = state().threads.one!.rows.map((row) => row.message)
    expect(createNativeChatMessageListProjection()(messages).conversation).toEqual(messages)
    expect(state().threads.one?.unread).toBe(1)
    expect(state().threads.one?.rows).toHaveLength(1)
    changeListening('one', 'read')
    changeListening('one', 'stop')
    appendListening(resumed, { ...tip, draft: 'stopped' })
    expect(state().threads.one?.unread).toBe(0)
    expect(state().threads.one?.rows).toHaveLength(1)
    expect(state().active).toBeNull()
  })
  it.each([
    '怎么解决这个情况',
    '为什么没有声音',
    'What happens if the schedule changes?',
    'Are we there yet?'
  ])('skips questions without a matching local rule instead of sending filler for %s', (text) => {
    expect(localPrompt(text)).toBeNull()
  })
  it.each([
    ['帮我确认一下', '第一步'],
    ['我 们 需 要 提 前 准 备', '第一步'],
    ['待会儿再看', '进度'],
    ['明天交付', '进度'],
    ['我们决定用第二套方案', '方案'],
    ['这个错误需要修复', '复现'],
    ['上线之前', '回滚'],
    ['提醒我给他们回电话', '提醒谁'],
    ['我来跟进一下', '谁负责']
  ])('keeps the local suggestion in Chinese for %s', (text, keyword) => {
    const tip = localPrompt(text)
    expect(tip?.draft).toContain(keyword)
    expect(tip?.reason).toMatch(/\p{Script=Han}/u)
    if (tip?.task) {
      expect(tip.task).toContain('待办清单')
    }
  })
  it('drafts a lookup in the spoken language without claiming to have searched', () => {
    expect(localPrompt('我之前有没有什么跟alignment相关的文章呢？')?.draft).toBe(
      '帮我找出关于“alignment”的文章，列出标题和出处。'
    )
    expect(localPrompt('Do I have any articles on alignment?')?.draft).toBe(
      'Find articles about “alignment” and list their titles and sources.'
    )
  })
  it.each([
    ['We should ask the design team.', 'next step'],
    ['Let’s check the report.', 'next step'],
    ['We need to call them.', 'next step'],
    ['I’ll send you a copy.', 'follow-up'],
    ['There is a bug in checkout.', 'problem'],
    ['The deadline is tomorrow.', 'timing'],
    ['Remind me to book a room.', 'reminder'],
    ['We decided on the smaller room.', 'choice']
  ])('suggests a relevant private question for %s', (text, category) => {
    expect(localPrompt(text)?.reason).toContain(category)
    expect(localPrompt(text)?.draft).toMatch(/\?$/)
  })
  it('rejects commands, invalid strings and oversized replies', () => {
    const create = { action: 'propose', evidence: [1, 1], ...tip }
    expect(
      parseListeningDecision(
        JSON.stringify({ ...create, reason: `Speaker unassigned. ${tip.reason}` })
      )
    ).toEqual({ action: 'propose', evidence: [1, 1], tip })
    expect(
      parseListeningDecision(JSON.stringify({ ...create, kind: 'commitment', task: 'Draft notes' }))
    ).toEqual({ action: 'propose', evidence: [1, 1], tip: { ...tip, task: 'Draft notes' } })
    for (const invalid of [
      JSON.stringify(tip),
      JSON.stringify({ ...create, action: 'update' }),
      JSON.stringify({ ...create, action: 'unknown' }),
      'untrusted',
      JSON.stringify({ ...create, draft: '/clear' }),
      JSON.stringify({ ...create, reason: 'x'.repeat(241) })
    ]) {
      expect(parseListeningDecision(invalid)).toBeNull()
    }
  })
})

it('only acts on the visible tip and preserves saved suggestions beyond the live buffer', () => {
  beginListening(session)
  const run = useListening.getState().active!.run
  const thread = () => useListening.getState().threads.one!
  appendListening(run)
  appendListening(run, tip)
  const rowId = thread().rows.at(-1)!.message.id
  handleTipAction('one', rowId, 'save')
  expect(thread().rows.at(-1)?.saved).toBe(true)
  for (let i = 0; i < 65; i++) {
    appendListening(run, { reason: 'Delivery', draft: `What about item ${i}?` })
  }
  expect(thread().rows.some((row) => row.message.id === rowId)).toBe(true)
  handleTipAction('one', rowId, 'draft')
  expect(thread().pendingDraft).toBeUndefined()
  const latest = thread().rows.at(-1)!.message.id
  handleTipAction('one', latest, 'draft')
  expect(thread().pendingDraft).toBe(latest)
  handleTipAction('one', latest, 'dismiss')
  expect(thread().rows.at(-1)?.dismissed).toBe(true)
})

it('does not overwrite a saved, dismissed, older or previous-session card', () => {
  beginListening(session)
  const run = useListening.getState().active!.run
  const rows = () => useListening.getState().threads.one!.rows
  appendListening(run)
  appendListening(run, tip)
  const first = rows().at(-1)!
  handleTipAction('one', first.message.id, 'save')
  const changed = { ...tip, draft: 'Changed?' }
  appendListening(run, changed, first.message.id)
  expect(rows().at(-1)?.tip).toEqual(tip)
  appendListening(run, { ...tip, draft: 'Second?' })
  const second = rows().at(-1)!
  appendListening(run, changed, first.message.id)
  handleTipAction('one', second.message.id, 'dismiss')
  appendListening(run, changed, second.message.id)
  expect(rows().at(-1)?.tip).toEqual(second.tip)
  changeListening('one', 'stop')
  beginListening(session)
  const next = useListening.getState().active!.run
  appendListening(next)
  appendListening(next, changed, second.message.id)
  expect(rows()).toHaveLength(2)
  expect(rows().at(-1)?.tip).toEqual(second.tip)
})

it('keeps new Bot turns and suggestions at the bottom across skewed clocks, stream updates and restart', () => {
  beginListening(session)
  const run = useListening.getState().active!.run
  appendListening(run)
  const project = createNativeChatMessageListProjection()
  const native: NativeChatMessage[] = []
  function read() {
    const thread = useListening.getState().threads.one!
    const display = listeningTimeline(thread.timeline, native, thread.rows)
    useListening.setState({ threads: { one: { ...thread, timeline: display.timeline } } })
    const rows = project(display.messages).conversation
    expect(rows.map((m) => m.timestamp)).toEqual(
      rows.map((m) => m.timestamp).toSorted((a, b) => a! - b!)
    )
    return rows.map((m) => m.id)
  }
  const turn = (id: string, sequence: number, timestamp: number): NativeChatMessage => ({
    id,
    timestamp,
    source: 'transcript',
    role: id === 'user' ? 'user' : 'assistant',
    journalPosition: { sequence, index: 0 },
    blocks: [{ type: 'text', text: id }]
  })
  expect(read()).toEqual([])
  native.push(turn('user', 1, Date.now() + 5000))
  expect(read()).toEqual(['user'])
  appendListening(run, tip)
  const first = useListening.getState().threads.one!.rows[0]!.message.id
  expect(read()).toEqual(['user', first])
  native.push(turn('agent', 2, 1))
  expect(read()).toEqual(['user', first, 'agent'])
  appendListening(run, { ...tip, draft: 'Another idea' })
  const second = useListening.getState().threads.one!.rows[1]!.message.id
  expect(read()).toEqual(['user', first, 'agent', second])
  native[1] = { ...turn('agent', 2, 100), blocks: [{ type: 'text', text: 'Updated' }] }
  native.push(turn('result', 3, 2))
  const ordered = ['user', first, 'agent', second, 'result']
  expect(read()).toEqual(ordered)
  const older = turn('older', 0, 1)
  native.unshift(older)
  expect(read()).toEqual(['older', ...ordered])
  native.shift()
  native.shift()
  expect(read()).toEqual(ordered.slice(1))
  native.unshift(turn('user', 1, 0))
  expect(read()).toEqual(ordered)
  changeListening(session.id, 'stop')
  beginListening(session)
  expect(read()).toEqual(ordered)
  appendListening(useListening.getState().active!.run)
  native.push(turn('concurrent', 4, 1))
  commitListening(useListening.getState().active!.run, {
    action: 'answer',
    intentId: 'later',
    version: 1,
    tip
  })
  const reply = useListening.getState().threads.one!.rows.at(-1)!.message.id
  expect(read()).toEqual([...ordered, 'concurrent', reply])
})

it('leaves accepted scope intact and appends one amendment and one completion after stop', () => {
  beginListening(session)
  const run = useListening.getState().active!.run
  appendListening(run)
  const task = { ...tip, task: 'Compare versions' }
  commitListening(run, { intentId: 'one', version: 1, action: 'propose', tip: task })
  const rows = () => useListening.getState().threads.one!.rows
  const original = rows()[0]!
  updateListeningThread('one', (thread) => ({
    ...thread,
    rows: [
      {
        ...original,
        answer: {
          scope: 'Reviewed',
          drafted: false,
          delegation: { bot: session.bot, sessionId: 'child', uid: 'item' }
        }
      }
    ]
  }))
  commitListening(run, {
    intentId: 'one',
    version: 2,
    action: 'refine',
    tip: { ...task, reason: 'Include costs' }
  })
  expect(rows()[0]?.answer?.scope).toBe('Reviewed')
  expect(rows()[1]).toMatchObject({ amendment: true, follows: original.message.id })
  expect(reviewable(rows(), rows()[0]!)).toBe(false)
  expect(reviewable(rows(), rows()[1]!)).toBe(true)
  changeListening('one', 'stop')
  completeListeningItem('one', 'other', 'Foreign')
  completeListeningItem('one', 'item', 'Ready for review')
  completeListeningItem('one', 'item', 'Replay')
  expect(rows().map((row) => row.text)).toEqual([tip.reason, 'Include costs', 'Ready for review'])
})
