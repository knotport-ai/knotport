import { recordAllSource, type ListeningInput } from '../../shared/speech/listening'
import { EventEmitter } from 'node:events'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ListeningEvent } from '../../shared/speech/listening-protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { IpcHandleListener } from './lazy-ipc-handle-group'
import { createIntentLoop } from '../speech/listening/intent-loop'
import { registerListeningCapture } from './listening-capture'
import type { ListeningBotContext } from '../speech/listening/bot-context'
import { listeningGeneration, resetListeningAccount } from '../speech/listening/account'

const mocks = vi.hoisted(() => ({
  root: '',
  user: 'owner',
  emit: vi.fn<(run: string, message: ListeningEvent) => void>(),
  start: vi.fn(),
  stop: vi.fn(async () => {}),
  pause: vi.fn(),
  resume: vi.fn(),
  mic: vi.fn(async () => true),
  send: vi.fn()
}))
vi.mock('../knotport-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => mocks.root,
  getKnotportProfileDirectory: () => mocks.root
}))
vi.mock('../knotport-profiles/cloud-auth/profile-cloud-auth-status', () => ({
  getKnotportProfileAuthStatusAsync: async () => ({
    activeProfileId: 'profile',
    state: 'connected',
    cloud: { userId: mocks.user }
  })
}))
beforeEach(async () => {
  mocks.user = 'owner'
  mocks.root = await mkdtemp(join(tmpdir(), 'listening-capture-'))
})
afterEach(async () => {
  await rm(mocks.root, { recursive: true, force: true })
})
vi.mock('electron', () => ({
  app: {
    on: vi.fn(),
    getPath: () => '/fixture/cache',
    getAppPath: () => '/fixture/app',
    isPackaged: false
  },
  BrowserWindow: {
    getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: mocks.send } }]
  },
  systemPreferences: { askForMediaAccess: mocks.mic }
}))
vi.mock('../speech/listening/permissions', () => ({
  microphoneGuidance: 'Check Microphone access'
}))
vi.mock('../speech/listening/pipeline', () => ({
  ListeningPipeline: class {
    constructor(_run: string, options: { emit: (run: string, message: ListeningEvent) => void }) {
      mocks.emit.mockImplementation(options.emit)
    }
    start = mocks.start
    stop = mocks.stop
    pause = mocks.pause
    resume = mocks.resume
  }
}))

function setup(
  initialize?: Parameters<typeof registerListeningCapture>[4],
  createLoop?: Parameters<typeof registerListeningCapture>[5]
) {
  vi.clearAllMocks()
  const sender = Object.assign(new EventEmitter(), { send: mocks.send, isDestroyed: () => false })
  const win = Object.assign(new EventEmitter(), { id: 42 })
  const handlers = new Map<string, IpcHandleListener>()
  const hide = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The owner callback only needs the window id and lifecycle emitter.
  const owner = (): BrowserWindow => win as unknown as BrowserWindow
  const capture = registerListeningCapture(
    { handle: (name, fn) => handlers.set(name, fn) },
    owner,
    hide,
    undefined,
    initialize,
    createLoop
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This handler only reads sender and uses the injected owner callback.
  const event = { sender } as unknown as IpcMainInvokeEvent
  const input: ListeningInput = {
    id: 'chat',
    run: 'listening-1',
    generation: listeningGeneration(),
    mic: false,
    bundle: 'com.example.player',
    ai: null
  }
  const start = () => handlers.get('listening:start')!(event, input)
  const command = (name: string, run = input.run) =>
    handlers.get('listening:command')!(event, input.id, name, run)
  const transcript = (id = input.id, mode = 'read') =>
    handlers.get('listening:transcript')!(event, id, mode)
  return { capture, sender, win, hide, start, command, input, transcript }
}

it.skipIf(process.platform !== 'darwin')(
  'fences account switches immediately and awaits process exit before completing',
  async () => {
    const { capture, hide, start, command } = setup()
    await start()
    expect(mocks.mic).not.toHaveBeenCalled()
    await command('pause')
    expect(mocks.pause).toHaveBeenCalledOnce()
    await command('resume', 'listening-2')
    expect(mocks.resume).toHaveBeenCalledWith('listening-2')
    let finish!: () => void
    mocks.stop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const done = vi.fn()
    const pending = resetListeningAccount().then(done)
    expect(capture.sessions.size).toBe(0)
    expect(hide).toHaveBeenCalledWith(42)
    expect(mocks.send).toHaveBeenCalledWith('listening:reset')
    await expect(start()).rejects.toThrow('unavailable')
    expect(done).not.toHaveBeenCalled()
    finish()
    await pending
    expect(done).toHaveBeenCalledOnce()
  }
)
it.skipIf(process.platform !== 'darwin')(
  'revokes a pending microphone request on close and cannot revive it after consent',
  async () => {
    const { input, win, start, hide } = setup()
    input.mic = true
    let allow!: (granted: boolean) => void
    mocks.mic.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          allow = resolve
        })
    )
    const pending = start()
    await vi.waitFor(() => expect(mocks.mic).toHaveBeenCalledOnce())
    win.emit('close')
    allow(true)
    await pending
    expect(hide).toHaveBeenCalledOnce()
    expect(mocks.start).not.toHaveBeenCalled()
    expect(mocks.stop).toHaveBeenCalledOnce()
  }
)
it.skipIf(process.platform !== 'darwin')(
  'cleans up on renderer loss without a renderer stop message',
  async () => {
    const { sender, start, hide, capture } = setup()
    await start()
    sender.emit('render-process-gone')
    expect(capture.sessions.size).toBe(0)
    expect(mocks.stop).toHaveBeenCalledOnce()
    expect(hide).toHaveBeenCalledOnce()
  }
)

it.skipIf(process.platform !== 'darwin')(
  'stops before opening a tap if an opted-in microphone request fails',
  async () => {
    const { input, start, capture } = setup()
    input.mic = true
    mocks.mic.mockRejectedValueOnce(new Error('Microphone unavailable'))
    await start()
    expect(mocks.mic).toHaveBeenCalledWith('microphone')
    expect(mocks.start).not.toHaveBeenCalled()
    expect(mocks.send).toHaveBeenCalledWith('listening:speech', input.run, {
      kind: 'error',
      message: 'Check Microphone access',
      settings: 'microphone'
    })
    expect(capture.sessions.size).toBe(0)
  }
)

it.skipIf(process.platform !== 'darwin')(
  'requires explicit room microphone consent and cleans up Record all on close',
  async () => {
    const { input, start, capture, win } = setup()
    input.bundle = recordAllSource
    await expect(start()).rejects.toThrow('unavailable')
    expect(mocks.mic).not.toHaveBeenCalled()
    input.mic = true
    mocks.mic.mockResolvedValueOnce(false)
    await start()
    expect(mocks.send).toHaveBeenCalledWith(
      'listening:speech',
      input.run,
      expect.objectContaining({ settings: 'microphone' })
    )
    expect(mocks.start).not.toHaveBeenCalled()
    await start()
    expect(mocks.mic).toHaveBeenCalledWith('microphone')
    expect(mocks.start).toHaveBeenCalledOnce()
    win.emit('close')
    expect(capture.sessions.size).toBe(0)
    expect(mocks.stop).toHaveBeenCalledTimes(2)
  }
)

it.skipIf(process.platform !== 'darwin')(
  'appends every unique final before coaching and keeps the private file across Stop and restart',
  async () => {
    const { input, start, command, transcript } = setup()
    input.id = '../room'
    await start()
    expect(await transcript(input.id, 'check')).toBe('')
    const speech = {
      kind: 'utterance',
      segment: 1,
      revision: 1,
      speaker: 'remote',
      final: true,
      text: 'Nice weather.'
    } as const
    mocks.emit(input.run, { ...speech, final: false, text: 'partial' })
    mocks.emit(input.run, { ...speech, revision: 2 })
    mocks.emit(input.run, { ...speech, revision: 3, text: 'duplicate' })
    mocks.emit(input.run, {
      ...speech,
      segment: 2,
      roomMic: true,
      speaker: 'unassigned',
      text: 'Yes.'
    })
    await command('pause')
    mocks.emit(input.run, { ...speech, segment: 3, text: 'paused' })
    await command('resume', 'listening-2')
    mocks.emit(input.run, { ...speech, segment: 4, text: 'stale' })
    mocks.emit('listening-2', { ...speech, speaker: 'unassigned', text: 'Overlap.' })
    await command('stop')
    mocks.emit('listening-2', { ...speech, segment: 5, text: 'late' })
    const saved = await transcript()
    expect(saved).toMatch(/^\[\d{4}-\d\d-\d\dT.*Z\] Remote: Nice weather\.\n/)
    expect(saved).toContain('Room microphone (unassigned): Yes.')
    expect(saved).toContain('Unassigned: Overlap.')
    expect(saved).not.toMatch(/partial|duplicate|paused|stale|late/)
    expect(await transcript('other')).toBeNull()
    const dir = join(mocks.root, 'listening')
    const [entry] = await readdir(dir)
    expect((await stat(join(dir, entry!))).mode & 0o777).toBe(0o700)
    expect((await stat(join(dir, entry!, 'listening-transcript.txt'))).mode & 0o777).toBe(0o600)
    await start()
    mocks.emit(input.run, { ...speech, speaker: 'local-mic', text: 'Welcome back.' })
    await command('stop')
    expect(await transcript()).toContain(saved)
    expect(await transcript()).toContain('Local microphone: Welcome back.')
    await resetListeningAccount()
    mocks.user = 'someone else'
    expect(await transcript()).toBeNull()
  }
)

it.skipIf(process.platform !== 'darwin')(
  'binds host context before capture only after model consent and discards it on stop',
  async () => {
    const loaded = Promise.withResolvers<ListeningBotContext>()
    const initialize = vi.fn(() => loaded.promise)
    const { input, start, command, capture } = setup(initialize)
    await start()
    expect(initialize).not.toHaveBeenCalled()
    await command('stop')
    input.ai = 'Gemini 4 Neon'
    const pending = start()
    await vi.waitFor(() => expect(initialize).toHaveBeenCalledWith(input.id, input.ai))
    expect(mocks.start).toHaveBeenCalledOnce()
    loaded.resolve({ snapshot: 'owner work', topics: new Map() })
    await pending
    expect(capture.sessions.get(42)?.host?.snapshot).toBe('owner work')
    await command('pause')
    await command('resume', 'listening-2')
    expect(initialize).toHaveBeenCalledTimes(2)
    await command('stop')
    expect(capture.sessions.size).toBe(0)
  }
)

it.skipIf(process.platform !== 'darwin')(
  'cannot start late when stopped while the Bot snapshot is loading',
  async () => {
    const loaded = Promise.withResolvers<ListeningBotContext>()
    const initialize = vi.fn(() => loaded.promise)
    const { input, start, command, capture } = setup(initialize)
    input.ai = 'Gemini 4 Neon'
    const pending = start()
    await vi.waitFor(() => expect(initialize).toHaveBeenCalledOnce())
    await command('stop')
    loaded.resolve({ snapshot: 'retired', topics: new Map() })
    await pending
    expect(mocks.start).not.toHaveBeenCalled()
    expect(capture.sessions.size).toBe(0)
  }
)

it.skipIf(process.platform !== 'darwin')(
  'ignores resumed host initialization after stop',
  async () => {
    const host = { snapshot: 'Host', topics: new Map() }
    const ready = Promise.withResolvers<typeof host>()
    const initialize = vi.fn().mockResolvedValueOnce(host).mockReturnValueOnce(ready.promise)
    const { input, start, command, capture } = setup(initialize)
    input.ai = 'Test'
    await start()
    await command('pause')
    const resume = command('resume', 'listening-2')
    await command('stop')
    ready.resolve(host)
    await resume
    expect(capture.sessions.size).toBe(0)
    expect(mocks.resume).not.toHaveBeenCalled()
  }
)

it.skipIf(process.platform !== 'darwin')(
  'fences provisional jobs and disposes each consent lease on pause, account reset and stop',
  async () => {
    const signals: AbortSignal[] = []
    const stopped = vi.fn()
    const { input, start, command } = setup(
      async () => ({ snapshot: 'Demo', topics: new Map() }),
      (_id, _model, _host, provisional, _trace, emit) => {
        const loop = createIntentLoop({
          provisional,
          emit,
          trace: vi.fn(),
          evaluate: async (_context, signal) => {
            signals.push(signal)
            return new Promise(() => {})
          }
        })
        const close = loop.dispose
        loop.dispose = () => {
          stopped()
          close()
        }
        return loop
      }
    )
    input.ai = 'model'
    input.provisional = true
    const partial = {
      kind: 'utterance',
      segment: 1,
      revision: 1,
      speaker: 'remote',
      text: 'Private',
      final: false
    } as const
    await start()
    mocks.emit(input.run, partial)
    await command('pause')
    expect(signals[0]?.aborted).toBe(true)
    await command('resume', 'listening-resume')
    mocks.emit('listening-resume', partial)
    await command('stop', 'listening-resume')
    expect(signals[1]?.aborted).toBe(true)
    await start()
    mocks.emit(input.run, partial)
    await resetListeningAccount()
    expect(signals[2]?.aborted).toBe(true)
    expect(stopped).toHaveBeenCalledTimes(3)
  }
)
