import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  parseListeningDecision,
  type ListeningDecision,
  type ListeningBridge
} from '../../../../shared/speech/listening'
import { listeningTimeline } from './listening-timeline'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { createNativeChatMessageListProjection } from '../native-chat/conversation/projection/native-chat-message-list-projection'
import { createCoach, localPrompt } from './listening-coach'
import {
  appendListening,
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
  it('makes no model calls in On device mode and only offers a task for follow-up', async () => {
    const emit = vi.fn()
    const suggest = vi.fn()
    const coach = createCoach('sample', null, { suggest, cancel: vi.fn() }, emit, vi.fn())
    coach.hear('We launch next week')
    await vi.advanceTimersByTimeAsync(1000)
    expect(emit.mock.calls[0]?.[0].draft).toContain('rollback')
    expect(emit.mock.calls[0]?.[0].task).toBeUndefined()
    coach.hear('follow up')
    expect(emit).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(30000)
    expect(emit).toHaveBeenCalledTimes(2)
    coach.hear('follow up')
    expect(emit.mock.calls[1]?.[0].task).toContain('action list')
    expect(suggest).not.toHaveBeenCalled()
    expect(localPrompt('Hello everyone')).toBeNull()
    coach.dispose()
  })
  it('cancels in-flight AI and ignores its late answer', async () => {
    const emit = vi.fn()
    let resolve!: (tip: ListeningDecision) => void
    const suggest = vi.fn(
      () =>
        new Promise<ListeningDecision>((done) => {
          resolve = done
        })
    )
    const cancel = vi.fn(async () => {})
    const coach = createCoach('sample', 'chosen', { suggest, cancel }, emit, vi.fn())
    coach.hear('a'.repeat(4000))
    coach.hear('latest')
    await vi.advanceTimersByTimeAsync(5000)
    expect(suggest).toHaveBeenCalledWith(
      'sample',
      'chosen',
      expect.objectContaining({
        newCount: 2,
        transcript: [
          expect.objectContaining({ text: 'a'.repeat(600) }),
          expect.objectContaining({ text: 'latest' })
        ]
      })
    )
    coach.dispose()
    resolve({ action: 'create', tip })
    await vi.advanceTimersByTimeAsync(5000)
    expect(cancel).toHaveBeenCalledWith('sample')
    expect(emit).not.toHaveBeenCalled()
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
  it('coalesces local bursts, cancels queued cards and ignores small talk', async () => {
    const emit = vi.fn()
    const coach = createCoach('room', null, { suggest: vi.fn(), cancel: vi.fn() }, emit, vi.fn())
    coach.hear('大家好，很高兴见到大家')
    coach.hear('Nice to see everyone')
    expect(emit).not.toHaveBeenCalled()
    coach.hear('明天再看')
    coach.hear('We should talk.')
    coach.hear('There is a bug.')
    expect(emit).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(30000)
    expect(emit).toHaveBeenCalledTimes(3)
    coach.hear('There is a bug.')
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: 'Check how to reproduce the problem.' })
    )
    coach.hear('Can we go?')
    coach.dispose()
    await vi.advanceTimersByTimeAsync(6000)
    expect(emit).toHaveBeenCalledTimes(4)
  })
  it('rejects commands, invalid strings and oversized replies', () => {
    const create = { action: 'create', ...tip }
    expect(
      parseListeningDecision(
        JSON.stringify({ ...create, reason: `Speaker unassigned. ${tip.reason}` })
      )
    ).toEqual({ action: 'create', tip })
    expect(
      parseListeningDecision(JSON.stringify({ ...create, kind: 'commitment', task: 'Draft notes' }))
    ).toEqual({ action: 'create', tip: { ...tip, task: 'Draft notes' } })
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

it('coalesces finals and drains every bounded batch after a slow request and expires old speech', async () => {
  const suggest = vi.fn<ListeningBridge['suggest']>().mockResolvedValue({ action: 'skip' })
  let finish!: (decision: ListeningDecision) => void
  suggest.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const emit = vi.fn()
  const coach = createCoach('test', 'chosen', { suggest, cancel: vi.fn() }, emit, vi.fn())
  coach.hear('first')
  await vi.advanceTimersByTimeAsync(90)
  coach.hear('second')
  await vi.advanceTimersByTimeAsync(9)
  expect(suggest).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  for (let i = 0; i < 24; i++) {
    coach.hear(String(i))
  }
  await vi.advanceTimersByTimeAsync(5000)
  expect(suggest).toHaveBeenCalledOnce()
  finish({ action: 'skip' })
  await vi.advanceTimersByTimeAsync(1)
  expect(suggest).toHaveBeenCalledTimes(3)
  const context = suggest.mock.calls[1]![2]
  expect(context.transcript).toHaveLength(20)
  expect(context.newCount).toBe(20)
  expect(context.transcript.at(-1)?.text).toBe('19')
  expect(suggest.mock.calls[2]![2].newCount).toBe(4)
  expect(suggest.mock.calls[2]![2].transcript.at(-1)?.text).toBe('23')
  await vi.advanceTimersByTimeAsync(180000)
  coach.hear('fresh')
  await vi.advanceTimersByTimeAsync(2500)
  expect(suggest.mock.calls[3]![2].transcript.map((item) => item.text)).toEqual(['fresh'])
  expect(emit).not.toHaveBeenCalled()
  coach.dispose()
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

it('evaluates continuous narration, drains later finals and recovers after a transient failure', async () => {
  const first = Promise.withResolvers<ListeningDecision>()
  const suggest = vi
    .fn<ListeningBridge['suggest']>()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({ action: 'unavailable' })
    .mockResolvedValueOnce({ action: 'create', tip })
  const cancel = vi.fn()
  const emit = vi.fn()
  const changed = vi.fn()
  const coach = createCoach('run', 'Gemini 4 Neon', { suggest, cancel }, emit, changed)
  for (let i = 0; i < 6; i++) {
    coach.hear(`Agent permissions ${i}`)
    await vi.advanceTimersByTimeAsync(2000)
  }
  expect(suggest).toHaveBeenCalledOnce()
  expect(cancel).not.toHaveBeenCalled()
  first.resolve({ action: 'skip' })
  await vi.advanceTimersByTimeAsync(1000)
  expect(suggest.mock.calls[1]![2].newCount).toBe(5)
  expect(changed).toHaveBeenCalledWith('unavailable')
  coach.retry()

  await vi.advanceTimersByTimeAsync(2500)
  expect(changed).toHaveBeenCalledWith('accepted')
  expect(emit).toHaveBeenCalledExactlyOnceWith(tip)
  coach.dispose()
})

it('keeps private resonance proposals reviewable for room speech without inferring ownership', async () => {
  const proposal = { ...tip, resonance: true as const, task: 'Compare per-task permissions.' }
  const suggest = vi
    .fn<ListeningBridge['suggest']>()
    .mockResolvedValue({ action: 'create', tip: proposal })
  const emit = vi.fn()
  const coach = createCoach('run', 'Gemini 4 Neon', { suggest, cancel: vi.fn() }, emit, vi.fn())
  coach.hear('Short-lived permissions expire after each task.', 'room-mic')
  await vi.advanceTimersByTimeAsync(2500)
  expect(emit).toHaveBeenCalledExactlyOnceWith(proposal)
  coach.dispose()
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
  native[1] = { ...turn('agent', 2, 100), blocks: [{ type: 'text', text: 'Updated' }] }
  native.push(turn('result', 3, 2))
  const ordered = ['user', first, 'agent', second, 'result']
  expect(read()).toEqual(ordered)
  changeListening(session.id, 'stop')
  beginListening(session)
  expect(read()).toEqual(ordered)
})

it('limits only voluntary topics after append and accepts new direct answers immediately', async () => {
  const emit = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  const suggest = vi
    .fn<ListeningBridge['suggest']>()
    .mockResolvedValue({ action: 'create', tip: { ...tip, topic: 'delivery' } })
  const coach = createCoach('run', 'model', { suggest, cancel: vi.fn() }, emit, vi.fn())
  for (const word of ['first', 'again', 'duplicate']) {
    coach.hear(word)
    await vi.advanceTimersByTimeAsync(100)
  }
  expect(emit).toHaveBeenCalledTimes(2)
  for (const word of ['time', 'place']) {
    suggest.mockResolvedValueOnce({
      action: 'create',
      tip: { reason: word, draft: '', direct: true, topic: 'delivery' }
    })
    coach.hear(word)
    await vi.advanceTimersByTimeAsync(100)
  }
  expect(emit).toHaveBeenCalledTimes(4)
  expect(parseListeningDecision('{"action":"create","direct":true,"reason":"Yes."}')).toEqual({
    action: 'create',
    tip: { direct: true, reason: 'Yes.', draft: '' }
  })
  coach.dispose()
})

it('keeps later speech moving during failure and cancels before the first transmission', async () => {
  const first = Promise.withResolvers<ListeningDecision>()
  const suggest = vi
    .fn<ListeningBridge['suggest']>()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue({ action: 'skip' })
  const stage = vi.fn()
  const coach = createCoach('run', 'model', { suggest, cancel: vi.fn() }, vi.fn(), stage)
  coach.hear('First')
  await vi.advanceTimersByTimeAsync(100)
  coach.hear('Second')
  first.resolve({ action: 'timeout' })
  await vi.advanceTimersByTimeAsync(0)
  expect(suggest).toHaveBeenCalledTimes(2)
  expect(suggest.mock.calls[1]![2].transcript.map((item) => item.text)).toEqual(['First', 'Second'])
  expect(stage).toHaveBeenCalledWith('timeout')
  coach.hear('Never transmit')
  coach.dispose()
  await vi.advanceTimersByTimeAsync(200)
  expect(suggest).toHaveBeenCalledTimes(2)
})
