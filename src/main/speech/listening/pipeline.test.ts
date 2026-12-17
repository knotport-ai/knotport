import * as models from './models'
import { spawn } from 'node:child_process'
import { expect, it, vi } from 'vitest'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ListeningMeter, Packets } from './packets'
import { captureFailure } from './permissions'
import { ListeningPipeline } from './pipeline'
import { prepareListeningModels } from './models'
import { speechAckBatch, type ListeningFrame } from '../../../shared/speech/listening-protocol'
function packet(track: number, size = 2048): Buffer {
  const raw = Buffer.alloc(8 + size)
  raw.writeUInt32LE(track)
  raw.writeUInt32LE(size, 4)
  return raw
}
it.each(['app', 'mic'] as const)(
  'meters %s energy once per two pairs and releases after quiet',
  (source) => {
    const meter = new ListeningMeter(true)
    const pair = (volume: number) => {
      const app = new Float32Array(512).fill(source === 'app' ? volume : 0)
      const mic = new Float32Array(512).fill(source === 'mic' ? volume : 0)
      expect(meter.push({ kind: 'frame', track: 'app', data: app })).toBeUndefined()
      return meter.push({ kind: 'frame', track: 'mic', data: mic })
    }
    expect(pair(0.1)).toBeUndefined()
    expect(pair(0)).toBeCloseTo(30 / 36)
    expect(meter.hearing).toBe(true)
    pair(0)
    expect(pair(0)).toBe(0)
    for (let i = 0; i < 10; i++) {
      pair(0)
    }
    expect(meter.hearing).toBe(false)
    pair(1)
    expect(pair(1)).toBe(1)
    expect(meter.push({ kind: 'reset' })).toBe(0)
    expect(meter.hearing).toBe(false)
  }
)
it('orders split frames, clears partials at reset and rejects unapproved tracks and excessive skew', () => {
  const frames: ListeningFrame[] = []
  const packets = new Packets(true, (f) => !!frames.push(f))
  const mic = packet(2)
  packets.push(mic.subarray(0, 4))
  packets.push(mic.subarray(4))
  packets.push(packet(0, 0))
  packets.push(packet(1))
  expect(frames).toEqual([{ kind: 'reset' }])
  packets.push(mic)
  expect(frames.slice(1)).toMatchObject([{ track: 'app' }, { track: 'mic' }])
  expect(() => packets.push(packet(1, 34000))).toThrow('skew')
  expect(() => new Packets(false, () => true).push(mic)).toThrow('Unexpected')
})
it('targets the correct Settings pane and distinguishes source changes', () => {
  expect(captureFailure('Core Audio error -1')).not.toHaveProperty('settings')
  expect(captureFailure('AudioPermissionError()')).toMatchObject({
    kind: 'error',
    settings: 'screen'
  })
  expect(captureFailure('Microphone permission required')).toMatchObject({ settings: 'microphone' })
  expect(captureFailure('Target exited or became ambiguous')).not.toHaveProperty('settings')
})
it('delivers every Record all microphone frame immediately with absent or silent system audio', () => {
  const frames: ListeningFrame[] = []
  const packets = new Packets(true, (f) => !!frames.push(f), true)
  const mic = packet(2)
  mic.writeFloatLE(0.25, 8)
  packets.push(mic)
  expect(frames).toMatchObject([{ track: 'mic' }])
  for (let i = 0; i < 200; i++) {
    if (i >= 100) {
      packets.push(packet(1))
    }
    packets.push(mic)
  }
  expect(
    frames.filter((f) => f.kind === 'frame' && f.track === 'mic' && f.data[0] === 0.25)
  ).toHaveLength(201)
  const app = packet(1)
  app.writeFloatLE(0.5, 8)
  packets.push(app)
  packets.push(mic)
  expect(frames.at(-2)).toMatchObject({ track: 'app' })
  expect(frames.at(-1)).toMatchObject({ track: 'mic' })
})
it('discards corrupt downloads and stops the consent helper during setup before spawning speech', async () => {
  const cache = await mkdtemp(join(tmpdir(), 'listening-models-'))
  try {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('bad model'))
    )
    await expect(
      prepareListeningModels(cache, new AbortController().signal, vi.fn())
    ).rejects.toThrow('digest')
    expect(await readdir(cache)).toEqual([])
    const tap = spawn(process.execPath, ['-e', 'process.stdin.resume()'])
    const openCapture = vi.fn(() => tap)
    const openSpeech = vi.fn()
    const emit = vi.fn()
    const pipeline = new ListeningPipeline('test', {
      cache,
      runtime: 'fixture',
      mic: false,
      bundle: 'test',
      emit,
      openSpeech,
      openCapture
    })
    const pending = pipeline.start()
    expect(openCapture).toHaveBeenCalledOnce()
    await pipeline.stop()
    expect(tap.signalCode).toBeTruthy()
    await pending
    expect(openSpeech).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
    await rm(cache, { recursive: true, force: true })
  }
})

it('handles 120 seconds of Record all frames across repeated speech IPC stalls', async () => {
  const ready = vi.spyOn(models, 'prepareListeningModels').mockResolvedValue(undefined)
  const tap = spawn(process.execPath, ['-e', 'process.stdin.resume()'])
  const worker = spawn(process.execPath, ['-e', 'process.stdin.resume()'], {
    stdio: ['pipe', 'ignore', 'ignore', 'ipc']
  })
  let drain: ((error: Error | null) => void) | undefined
  const send = vi.spyOn(worker, 'send').mockImplementation((frame, ...args) => {
    if (typeof frame === 'object' && frame && 'kind' in frame && frame.kind === 'stop') {
      worker.stdin?.end()
      return true
    }
    const callback = args.at(-1)
    if (typeof callback === 'function') {
      drain = callback
    }
    return false
  })
  const emit = vi.fn()
  const pipeline = new ListeningPipeline('session', {
    cache: 'fixture',
    runtime: 'fixture',
    bundle: ':record-all:',
    mic: true,
    openSpeech: () => worker,
    openCapture: () => tap,
    emit
  })
  try {
    await pipeline.start()
    worker.emit('message', { kind: 'ready' })
    drain?.(null)
    tap.stdout.emit('data', packet(1))
    expect(send).toHaveBeenCalledTimes(2)
    expect(tap.stdout.isPaused()).toBe(true)
    expect(emit).not.toHaveBeenCalledWith('session', expect.objectContaining({ kind: 'error' }))
    drain?.(null)
    expect(tap.stdout.isPaused()).toBe(false)
    worker.emit('message', { kind: 'utterance', epoch: 1, text: 'Grant access per task.' })
    expect(emit).toHaveBeenCalledWith('session', expect.objectContaining({ kind: 'utterance' }))
    const room = {
      kind: 'utterance',
      epoch: 1,
      speaker: 'unassigned',
      final: true,
      evidence: { track: 'mic', overlapFraction: 0.1, echo: false }
    }
    worker.emit('message', room)
    expect(emit).toHaveBeenLastCalledWith('session', { ...room, roomMic: true })
    const beforeEcho = emit.mock.calls.length
    worker.emit('message', { ...room, evidence: { ...room.evidence, echo: true } })
    expect(emit).toHaveBeenCalledTimes(beforeEcho)
    // A successful IPC write only means the input reached the child.
    for (let i = 2; i < 8 * speechAckBatch; i++) {
      tap.stdout.emit('data', packet(1))
      drain?.(null)
    }
    expect(tap.stdout.isPaused()).toBe(true)
    worker.emit('message', { kind: 'processed' })
    expect(tap.stdout.isPaused()).toBe(false)
    tap.stdout.emit('data', packet(1))
    worker.emit('message', { kind: 'processed' })
    expect(tap.stdout.isPaused()).toBe(true)
    drain?.(null)
    expect(tap.stdout.isPaused()).toBe(false)
    // Two tracks, 512 samples per frame at 16 kHz. Keep inference behind
    // capture and release only one batch each time the window fills.
    const frames = 2 * ((120 * 16000) / 512)
    const before = send.mock.calls.length
    let stalls = 0
    for (let index = 0; index < frames; index++) {
      tap.stdout.emit('data', packet((index % 2) + 1))
      drain?.(null)
      if (tap.stdout.isPaused()) {
        stalls++
        worker.emit('message', { kind: 'processed' })
        expect(tap.stdout.isPaused()).toBe(false)
      }
    }
    expect(stalls).toBeGreaterThan(450)
    expect(send).toHaveBeenCalledTimes(before + frames)
    expect(emit).not.toHaveBeenCalledWith('session', expect.objectContaining({ kind: 'error' }))
  } finally {
    ready.mockRestore()
    await pipeline.stop()
  }
})

it('drains speech stderr without exposing its contents in the main log', async () => {
  const ready = vi.spyOn(models, 'prepareListeningModels').mockResolvedValue(undefined)
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const emit = vi.fn()
  const pipeline = new ListeningPipeline('session', {
    cache: 'fixture',
    runtime: 'fixture',
    bundle: ':record-all:',
    mic: true,
    openCapture: () => spawn(process.execPath, ['-e', 'process.stdin.resume()']),
    openSpeech: () =>
      spawn(process.execPath, [
        '-e',
        "process.stderr.write('x'.repeat(4096)); process.stderr.write('tail'); process.exitCode = 17"
      ]),
    emit
  })
  try {
    await pipeline.start()
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith('[listening] Local speech exited unexpectedly', {
        code: 17,
        signal: null
      })
    )
    expect(emit).toHaveBeenCalledExactlyOnceWith('session', {
      kind: 'error',
      message: 'Local speech stopped. Restart Listening or check the local runtime.'
    })
  } finally {
    await pipeline.stop()
    log.mockRestore()
    ready.mockRestore()
  }
})
