import { setActiveSink } from '../observability/tracer'
import { listeningTrace } from '../speech/listening/trace'
import { EventEmitter } from 'node:events'
import type { Store } from '../persistence/loading-store/store'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import type { IpcHandleListener } from './lazy-ipc-handle-group'
import { registerListeningHandlers } from './listening'
import { generateListeningTip } from '../speech/listening-suggestions'

const fixture = vi.hoisted(() => ({
  run: 'listening-1',
  ai: 'Gemini 4 Neon',
  host: { snapshot: 'Builder', topics: new Map() }
}))
vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: () => ({ id: 1 }) } }))
vi.mock('./ui', () => ({ isTrustedUIRendererMainFrame: () => true }))
vi.mock('../speech/listening-widget', () => ({ createListeningWidget: vi.fn() }))
vi.mock('../speech/listening-suggestions', () => ({ generateListeningTip: vi.fn() }))
vi.mock('./listening-capture', () => ({
  registerListeningCapture: () => ({ sessions: new Map([[1, fixture]]) })
}))

function setup() {
  vi.useFakeTimers()
  const handlers = new Map<string, IpcHandleListener>()
  const ipc = { handle: (name: string, fn: IpcHandleListener) => handlers.set(name, fn) }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Mocked generation never accesses the store or runtime.
  registerListeningHandlers(ipc, {} as Store, {} as KnotportRuntimeService)
  const sender = new EventEmitter()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only renderer lifecycle events are read.
  const event = { sender } as unknown as IpcMainInvokeEvent
  const suggest = () =>
    handlers.get('listening:suggest')!(event, fixture.run, fixture.ai, {
      transcript: [{ text: 'Agent permissions', source: 'remote', timestamp: 1 }],
      newCount: 1,
      suggestions: [],
      userMessages: [],
      canCreate: true
    })
  const cancel = () => handlers.get('listening:cancel')!(event, fixture.run)
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof generateListeningTip>>>()
  vi.mocked(generateListeningTip).mockImplementationOnce(
    (_store, _env, _model, _host, _context, signal) => {
      signal.addEventListener('abort', () => pending.reject(signal.reason), { once: true })
      return pending.promise
    }
  )
  return { suggest, cancel, sender, pending }
}
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it('keeps an in-flight Neon evaluation across duplicate calls and the old 30-second deadline', async () => {
  const { suggest, pending } = setup()
  const first = suggest()
  await vi.advanceTimersByTimeAsync(31000)
  await expect(suggest()).resolves.toEqual({ action: 'superseded' })
  expect(generateListeningTip).toHaveBeenCalledOnce()
  expect(vi.mocked(generateListeningTip).mock.calls[0]![5].aborted).toBe(false)
  const decision = {
    action: 'create',
    tip: { reason: 'Agent trust', draft: 'Check access.' }
  } as const
  pending.resolve(decision)
  await expect(first).resolves.toEqual(decision)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['cancel', 'renderer', 'timeout'])(
  'settles %s without rejecting the IPC with AbortError',
  async (reason) => {
    const { suggest, cancel, sender } = setup()
    const first = suggest()
    if (reason === 'cancel') {
      cancel()
    } else if (reason === 'renderer') {
      sender.emit('destroyed')
    } else {
      await vi.advanceTimersByTimeAsync(65000)
    }
    await expect(first).resolves.toEqual({ action: reason === 'timeout' ? 'timeout' : 'canceled' })
    expect(sender.listenerCount('destroyed')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  }
)

it('records only bounded stage metadata with separate monotonic run sequences', () => {
  const push = vi.fn()
  setActiveSink({ push, flush: vi.fn(), close: vi.fn() })
  try {
    const trace = listeningTrace()
    trace('final', { gate: 'overlap', overlap: 0.1 })
    trace('dispatch', { queueMs: 100, bytes: 6000 })
    trace('runner-ready')
    trace('first-output')
    trace('parsed', { action: 'create' })
    trace('append')
    listeningTrace()('abort', { gate: 'control' })
    const entries = push.mock.calls.map(([record]) => record.attributes)
    expect(entries.map((entry) => entry.seq)).toEqual([1, 2, 3, 4, 5, 6, 1])
    expect(entries[0].run).not.toBe(entries.at(-1).run)
    expect(entries[5].elapsedMs).toBeGreaterThanOrEqual(entries[0].elapsedMs)
    expect(
      entries
        .flatMap((entry) => Object.keys(entry))
        .every((key) =>
          [
            'run',
            'seq',
            'elapsedMs',
            'stage',
            'gate',
            'overlap',
            'queueMs',
            'bytes',
            'action'
          ].includes(key)
        )
    ).toBe(true)
  } finally {
    setActiveSink(null)
  }
})
