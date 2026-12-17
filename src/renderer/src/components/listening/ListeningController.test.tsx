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
  const history = vi.fn<ListeningBridge['history']>().mockResolvedValue(undefined)
  const bridge: Partial<ListeningBridge> = {
    history,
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
  return { run, reset, unmount, control, widget, action, speech, bot, start, history }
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
    label: 'Preparing speech',
    detail: 'Downloading local speech models · 42% · 105 / 250 MB',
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
it('keeps speculation inside the capsule and routes retry and cancellation to the live run', async () => {
  const { speech, widget, control, run, action } = await setup(true, 'chosen')
  act(() => {
    speech(run, { ...first, roomMic: true, final: false })
    speech(run, { kind: 'intent', stage: 'provisional' })
  })
  expect(useListening.getState().threads.chat!.rows).toEqual([])
  expect(widget).toHaveBeenLastCalledWith(
    expect.objectContaining({ stageLabel: 'Previewing', latest: '' })
  )
  act(() => speech(run, { kind: 'intent', stage: 'unavailable' }))
  act(() => action('chat', 'retry'))
  expect(control).toHaveBeenCalledWith('chat', 'retry', run)
  act(() => speech(run, { kind: 'intent', stage: 'delayed' }))
  act(() => action('chat', 'cancel'))
  expect(control).toHaveBeenCalledWith('chat', 'cancel', run)
  expect(useListening.getState().threads.chat!.rows).toEqual([])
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

it('links a material refinement at the tail after a typed turn and ignores a replay', async () => {
  const { run, speech, history, widget, action } = await setup(true, 'chosen')
  const first = {
    intentId: 'goal',
    version: 1,
    action: 'propose',
    tip: { reason: 'Review the report', draft: 'Review it', task: 'Review the report' }
  } as const
  const second = {
    ...first,
    version: 2,
    action: 'refine',
    tip: { ...first.tip, reason: 'Review the appendix' }
  } as const
  const send = (commit: typeof first | typeof second) =>
    speech(run, { kind: 'intent', stage: 'accepted', commit })
  act(() => send(first))
  const original = useListening.getState().threads.chat!.rows[0]!
  act(() => {
    changeListening('chat', 'float')
    captureListeningMessages('chat', [
      {
        id: 'typed',
        role: 'user',
        source: 'transcript',
        timestamp: Date.now(),
        blocks: [{ type: 'text', text: 'Just the appendix' }]
      }
    ])
    send(second)
    send(second)
    action('chat', 'return')
  })
  expect(history).toHaveBeenLastCalledWith(
    run,
    expect.objectContaining({
      userMessages: [expect.objectContaining({ text: 'Just the appendix' })]
    })
  )
  const rows = useListening.getState().threads.chat!.rows
  expect(rows).toHaveLength(2)
  expect(rows[0]).toBe(original)
  expect(rows[1]?.follows).toBe(original.message.id)
  expect(widget).toHaveBeenLastCalledWith(
    expect.objectContaining({ rowId: rows[1]?.message.id, unread: 2 })
  )
})
it.each(['stop', 'reset'] as const)('discards delayed events after %s', async (mode) => {
  const { run, speech, action, reset } = await setup(true, 'chosen')
  act(() => speech(run, { kind: 'intent', stage: 'delayed' }))
  act(() => (mode === 'stop' ? action('chat', 'stop') : reset()))
  act(() =>
    speech(run, {
      kind: 'intent',
      stage: 'accepted',
      commit: { action: 'answer', intentId: 'old', version: 1, tip: { reason: 'Late', draft: '' } }
    })
  )
  expect(useListening.getState().threads.chat?.rows ?? []).toEqual([])
})
