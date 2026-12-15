import { captureListeningMessages } from './listening-chat-context'
// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { recordAllSource, type ListeningBridge } from '../../../../shared/speech/listening'
import {
  beginListening,
  changeListening,
  clearListening,
  useListening,
  useListeningLevel
} from './listening-store'
import ListeningController from './ListeningController'

const mocks = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock('../bots/bot-session-open', () => ({ openBotSession: mocks.open }))
vi.mock('@/store', () => ({
  useAppStore: Object.assign(() => true, { getState: () => ({ dictationState: 'idle' }) })
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), warning: vi.fn() } }))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  clearListening()
})

async function setup(live = true, ai: string | null = null) {
  let speech!: Parameters<ListeningBridge['onSpeech']>[0]
  let action!: Parameters<ListeningBridge['onAction']>[0]
  let reset!: () => void
  const widget = vi.fn(async () => {})
  const control = vi.fn(async () => {})
  const start = vi.fn(async () => {})
  const suggest = vi.fn<ListeningBridge['suggest']>().mockResolvedValue({
    action: 'create',
    tip: { reason: 'Unresolved', draft: 'Who can check?', task: 'Assign this' }
  })
  const bridge: Partial<ListeningBridge> = {
    suggest,
    widget,
    start,
    control,
    onSpeech: (cb) => {
      speech = cb
      return vi.fn()
    },
    onReset: (cb) => {
      reset = cb
      return vi.fn()
    },
    onAction: (cb) => {
      action = cb
      return vi.fn()
    }
  }
  vi.stubGlobal('api', { speech: { listening: bridge } })
  const bot = makeTestBot({ id: 'demo' })
  const { unmount } = render(<ListeningController />)
  expect(start).not.toHaveBeenCalled()
  await act(async () =>
    beginListening({
      id: 'chat',
      bot,
      source: 'synthetic',
      ai,
      bundle: ai ? recordAllSource : 'com.example.app',
      mic: !!ai,
      generation: 0
    })
  )
  const run = useListening.getState().active!.run
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ run, mic: !!ai, ai }))
  if (live) {
    act(() => speech(run, { kind: 'live' }))
  }
  return { run, reset, unmount, control, widget, action, speech, bot, start, suggest }
}

it('publishes startup progress to chat and widget, then scopes meter updates to the live run', async () => {
  const { run, widget, speech, action, start } = await setup(false)
  expect(widget).toHaveBeenCalledWith(
    expect.objectContaining({ startup: expect.objectContaining({ percent: 0 }) })
  )
  expect(start.mock.invocationCallOrder[0]).toBeLessThan(widget.mock.invocationCallOrder[0]!)
  act(() =>
    speech(run, { kind: 'progress', stage: 'downloading', bytes: 105000000, total: 250000000 })
  )
  const startup = {
    label: 'Downloading local speech models',
    detail: '42% · 105 / 250 MB',
    percent: 42
  }
  expect(useListening.getState().active?.startup).toEqual(startup)
  expect(widget).toHaveBeenLastCalledWith(expect.objectContaining({ startup }))
  act(() => speech(run, { kind: 'waiting' }))
  expect(useListening.getState().active?.startup).toBeUndefined()
  act(() => speech(run, { kind: 'live' }))
  widget.mockClear()
  act(() => speech(run, { kind: 'level', level: 0.8, hearing: true }))
  expect(useListeningLevel.getState()).toEqual({ run, level: 0.8, hearing: true })
  expect(widget).not.toHaveBeenCalled()
  const session = useListening.getState().threads.chat!.session
  await act(async () => {
    action('chat', 'stop')
    beginListening({ ...session })
  })
  const next = useListening.getState().active!
  expect(start).toHaveBeenCalledTimes(2)
  expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'chat', run: next.run }))
  act(() => speech(run, { kind: 'error', message: 'old capture' }))
  expect(useListening.getState().active).toBe(next)
})

const first = {
  kind: 'utterance',
  segment: 1,
  revision: 1,
  final: true,
  speaker: 'remote',
  text: 'our launch'
} as const
it('previews room speech locally and sends only clean finals to the chosen model', async () => {
  vi.useFakeTimers()
  const { run, speech, suggest, action, widget } = await setup(true, 'claude')
  const room = { ...first, roomMic: true, speaker: 'unassigned' } as const
  await act(async () => {
    speech(run, { ...room, final: false, text: 'We need' })
    await vi.advanceTimersByTimeAsync(5000)
  })
  expect(suggest).not.toHaveBeenCalled()
  expect(useListening.getState().active?.preview).toBe('We need')
  await act(async () => {
    speech(run, { ...room, revision: 2, text: 'We need a review.' })
    speech(run, { ...first, segment: 2, speaker: 'unassigned', text: 'overlap' })
    await vi.advanceTimersByTimeAsync(2500)
  })
  expect(suggest).toHaveBeenCalledExactlyOnceWith(
    run,
    'claude',
    expect.objectContaining({
      transcript: [{ source: 'room-mic', timestamp: expect.any(Number), text: 'We need a review.' }]
    })
  )
  expect(useListening.getState().threads.chat?.rows.at(-1)?.tip).toEqual({
    reason: 'Unresolved',
    draft: 'Who can check?'
  })
  expect(JSON.stringify(widget.mock.calls)).not.toContain('We need')
  act(() => action('chat', 'stop'))
  expect(useListening.getState().active).toBeNull()
  expect(JSON.stringify(useListening.getState().threads)).not.toContain('We need')
})
it('falls back to on-device room prompts if the selected model fails', async () => {
  vi.useFakeTimers()
  const { run, speech, suggest } = await setup(true, 'codex')
  suggest.mockRejectedValueOnce(new Error('unavailable'))
  await act(async () => {
    speech(run, { ...first, roomMic: true, speaker: 'unassigned', text: 'Follow up tomorrow' })
    await vi.advanceTimersByTimeAsync(2500)
  })
  expect(useListening.getState().active?.modelFailed).toBe(true)
  const tip = useListening.getState().threads.chat?.rows.at(-1)?.tip
  expect(tip?.reason).toContain('follow-up')
  expect(tip?.task).toBeUndefined()
})
it('scopes revisions to one run and stops the widget and capture synchronously', async () => {
  vi.useFakeTimers()
  const { run, speech, widget, action, control, bot } = await setup()
  await act(async () => {
    speech('other', first)
    speech(run, { ...first, final: false, text: 'follow up' })
    await vi.advanceTimersByTimeAsync(900)
  })
  expect(useListening.getState().active?.preview).toContain('follow up')
  expect(useListening.getState().threads.chat?.unread).toBe(0)
  await act(async () => {
    speech(run, { ...first, revision: 2 })
    speech(run, { ...first, revision: 3, text: 'after the meeting' })
    await vi.advanceTimersByTimeAsync(900)
  })
  expect(widget).toHaveBeenLastCalledWith(
    expect.objectContaining({ unread: 1, latest: expect.stringContaining('rollback') })
  )
  expect(useListening.getState().active?.preview).toBe(first.text)
  act(() => action('chat', 'pause'))
  expect(control).toHaveBeenCalledWith('chat', 'pause', run)
  expect(widget).toHaveBeenLastCalledWith(expect.objectContaining({ paused: true, unread: 1 }))
  act(() => action('chat', 'return'))
  expect(mocks.open).toHaveBeenCalledWith(bot, 'chat')
  act(() => action('chat', 'read'))
  act(() => action('chat', 'resume'))
  const resumed = useListening.getState().active!.run
  expect(control).toHaveBeenCalledWith('chat', 'resume', resumed)
  await act(async () => {
    speech(resumed, { kind: 'live' })
    speech(run, { ...first, segment: 2, text: 'follow up' })
    await vi.advanceTimersByTimeAsync(900)
  })
  expect(widget).toHaveBeenLastCalledWith(expect.objectContaining({ paused: false, unread: 0 }))
  act(() => action('chat', 'stop'))
  expect(control).toHaveBeenCalledWith('chat', 'stop', resumed)
  expect(widget).toHaveBeenLastCalledWith(null)
  expect(useListening.getState().active).toBeNull()
})
it('clears account history and never promotes overlap to an owner task', async () => {
  const { run, speech, reset, control } = await setup()
  act(() => speech(run, { ...first, speaker: 'unassigned', text: 'I will follow up' }))
  const row = useListening.getState().threads.chat?.rows.at(-1)
  expect(row?.text).not.toContain('Speaker unassigned')
  expect(row?.tip?.task).toBeUndefined()
  act(reset)
  expect(control).toHaveBeenCalledWith('chat', 'stop', run)
  act(() => speech(run, first))
  expect(useListening.getState().threads).toEqual({})
})
it('stops a paused session when its owner unmounts', async () => {
  const { run, action, unmount, control } = await setup()
  act(() => action('chat', 'pause'))
  unmount()
  expect(control).toHaveBeenLastCalledWith('chat', 'stop', run)
})

it('keeps a microphone or tap failure visible in chat after the widget closes', async () => {
  const { run, speech, widget } = await setup()
  const message = 'Audio Capture denied. Check System Settings.'
  act(() => speech(run, { kind: 'error', message }))
  expect(useListening.getState().active).toBeNull()
  expect(useListening.getState().threads.chat?.failure).toBe(message)
  expect(widget).toHaveBeenLastCalledWith(null)
})

it('waits through quiet intervals, keeps Settings hidden and allows pause', async () => {
  const { run, speech, action, control } = await setup()
  act(() => speech(run, { kind: 'waiting' }))
  expect(useListening.getState().active).toMatchObject({ phase: 'waiting', settings: undefined })
  act(() => speech(run, { kind: 'live' }))
  expect(useListening.getState().active).toMatchObject({ phase: 'live', settings: undefined })
  act(() => speech(run, { kind: 'waiting' }))
  act(() => action('chat', 'pause'))
  expect(control).toHaveBeenCalledWith('chat', 'pause', run)
})

it('sends explicit Float changes without restarting capture and clears the toggle on Return', async () => {
  const { widget, start, action, control } = await setup()
  act(() => changeListening('chat', 'float'))
  expect(widget).toHaveBeenLastCalledWith(expect.objectContaining({ floating: true }))
  act(() => action('chat', 'return'))
  expect(widget).toHaveBeenLastCalledWith(expect.objectContaining({ floating: false }))
  expect(start).toHaveBeenCalledOnce()
  expect(control).not.toHaveBeenCalled()
})

it('keeps six room finals about one research request on one card, including the widget', async () => {
  vi.useFakeTimers()
  const { run, speech, suggest, widget } = await setup(true, 'claude')
  const thread = () => useListening.getState().threads.chat!
  let segment = 0
  const hear = async (text: string) => {
    await act(async () => {
      speech(run, { ...first, speaker: 'unassigned', roomMic: true, segment: ++segment, text })
      await vi.advanceTimersByTimeAsync(7000)
    })
  }
  const utterances = [
    '帮我开一个...',
    '查一查这个最近的...',
    'agent 论文',
    'mtiag论文',
    'multi-agent 论文',
    '简单查一下'
  ]
  const initial = { reason: '要查最近的 agent 论文吗？', draft: '查一下最近的 agent 论文' }
  const refined = {
    reason: '要看最近的 multi-agent 论文吗？',
    draft: '查一下最近的 multi-agent 论文'
  }
  suggest.mockResolvedValue({ action: 'skip' })
  await hear(utterances[0]!)
  await hear(utterances[1]!)
  expect(thread().rows).toHaveLength(0)
  expect(thread().unread).toBe(0)
  suggest.mockResolvedValueOnce({ action: 'create', tip: initial })
  await hear(utterances[2]!)
  const { id, timestamp } = thread().rows.at(-1)!.message
  act(() => {
    const sent = {
      id: 'sent',
      role: 'user',
      source: 'transcript',
      timestamp: Date.now(),
      blocks: [{ type: 'text', text: '优先看综述' }]
    } as const
    captureListeningMessages('chat', [
      { ...sent, blocks: [...sent.blocks], timestamp: Date.now() - 30000 },
      { ...sent, blocks: [...sent.blocks], queued: true },
      { ...sent, blocks: [...sent.blocks], role: 'assistant' },
      { ...sent, blocks: [...sent.blocks] }
    ])
  })
  await hear(utterances[3]!)
  suggest.mockResolvedValueOnce({ action: 'update', targetId: id, tip: refined })
  await hear(utterances[4]!)
  expect(suggest.mock.calls.at(-1)![2]).toMatchObject({
    newCount: 1,
    canCreate: false,
    suggestions: [{ id, ...initial, editable: true }],
    userMessages: [{ text: '优先看综述' }]
  })
  // Even a mistaken create response cannot bypass the cooldown.
  suggest.mockResolvedValueOnce({ action: 'create', tip: initial })
  await hear(utterances[5]!)
  const last = suggest.mock.calls.at(-1)![2]
  expect(last.transcript.map((item) => item.text)).toEqual(utterances)
  expect(last.transcript[5]!.timestamp - last.transcript[0]!.timestamp).toBe(35000)
  expect(last.suggestions).toEqual([{ id, ...refined, editable: true }])
  expect(thread().rows).toHaveLength(1)
  expect(thread().unread).toBe(1)
  const text = refined.reason
  expect(thread().rows.at(-1)).toMatchObject({
    tip: refined,
    text,
    message: { id, timestamp, blocks: [{ type: 'text', text }] }
  })
  expect(widget).toHaveBeenLastCalledWith(
    expect.objectContaining({ rowId: id, latest: `${text}\n${refined.draft}`, unread: 1 })
  )
})
