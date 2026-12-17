import { setActiveSink } from '../observability/tracer'
import { listeningTrace } from '../speech/listening/trace'
import type { Store } from '../persistence/loading-store/store'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import type { IpcHandleListener } from './lazy-ipc-handle-group'
import { registerListeningHandlers } from './listening'
const fixture = vi.hoisted(() => ({
  run: 'listening-1',
  ai: 'selected',
  paused: false,
  revoke: vi.fn(),
  loop: { history: vi.fn() }
}))
vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: () => ({ id: 1 }) } }))
vi.mock('./ui', () => ({ isTrustedUIRendererMainFrame: () => true }))
vi.mock('../speech/listening-widget', () => ({ createListeningWidget: vi.fn() }))
vi.mock('../speech/listening/evaluator', () => ({ createEvaluator: vi.fn() }))
vi.mock('../speech/listening-suggestions', () => ({ listeningModels: vi.fn() }))
vi.mock('./listening-capture', () => ({
  registerListeningCapture: () => ({ sessions: new Map([[1, fixture]]) })
}))

it('accepts only bounded history on the live lease and revokes it on provider changes', () => {
  const handlers = new Map<string, IpcHandleListener>()
  const ipc = { handle: (name: string, fn: IpcHandleListener) => handlers.set(name, fn) }
  const onSettingsChanged = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only the settings listener is needed with the capture fixture.
  const store = { onSettingsChanged } as unknown as Store
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The injected capture does not access runtime APIs.
  const runtime = {} as KnotportRuntimeService
  registerListeningHandlers(ipc, store, runtime)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The owner check is mocked.
  const event = {} as IpcMainInvokeEvent
  const sync = handlers.get('listening:history')!
  const input = { userMessages: [], delegated: [] }
  sync(event, 'stale', input)
  fixture.paused = true
  sync(event, fixture.run, input)
  fixture.paused = false
  expect(fixture.loop.history).not.toHaveBeenCalled()
  expect(() =>
    sync(event, fixture.run, {
      ...input,
      userMessages: Array.from({ length: 100 }, () => ({ text: 'test', timestamp: 1 }))
    })
  ).toThrow()
  sync(event, fixture.run, { ...input, transcript: ['untrusted'] })
  expect(fixture.loop.history).toHaveBeenCalledExactlyOnceWith(input)
  onSettingsChanged.mock.calls[0]![0](
    { activeClaudeManagedAccountId: null },
    { voice: { enabled: true } }
  )
  expect(fixture.revoke).toHaveBeenCalledOnce()
  expect(handlers.has('listening:suggest')).toBe(false)
})

it('records only bounded stage metadata with separate monotonic run sequences', () => {
  const push = vi.fn()
  setActiveSink({ push, flush: vi.fn(), close: vi.fn() })
  try {
    const trace = listeningTrace()
    trace('final', { gate: 'overlap', overlap: 0.1 })
    trace('dispatch', { queueMs: 100, bytes: 6000 })
    trace('runner-ready')
    trace('first-output')
    trace('parsed', { action: 'propose' })
    const metadata = {
      mode: 'warm',
      cadenceMs: 384,
      finalToDispatchMs: 4,
      privateNote: 'Sensitive text'
    } as const
    trace('preview', metadata)
    trace('preview-drop')
    trace('idempotency-hit')
    trace('append')
    listeningTrace()('abort', { gate: 'control' })
    const entries = push.mock.calls.map(([record]) => record.attributes)
    expect(entries.map((entry) => entry.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 1])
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
            'mode',
            'cadenceMs',
            'finalToDispatchMs',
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
