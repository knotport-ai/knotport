// @vitest-environment happy-dom
import { fork, spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createElement } from 'react'
import { createRequire } from 'node:module'
import { act, cleanup, render } from '@testing-library/react'
import { it, vi, expect } from 'vitest'
import { createIntentLoop } from '../../src/main/speech/listening/intent-loop'
import { SegmentEvidence, Suppressor } from '../../native/listening/suppression'
import { recordAllSource } from '../../src/shared/speech/listening'
import { backgroundHelper } from '../../src/main/speech/listening/speech-child'
import { ListeningPipeline } from '../../src/main/speech/listening/pipeline'
import ListeningController from '../../src/renderer/src/components/listening/ListeningController'
import {
  beginListening,
  changeListening,
  clearListening,
  useListening
} from '../../src/renderer/src/components/listening/listening-store'

vi.mock('@/store', () => ({
  useAppStore: Object.assign(() => true, { getState: () => ({ dictationState: 'idle' }) })
}))
vi.mock('../../src/renderer/src/components/bots/bot-session-open', () => ({
  openBotSession: vi.fn()
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), warning: vi.fn() } }))

function fixture(cache, dir, host) {
  const chinese = join(cache, 'zh.wav')
  expect(createHash('sha256').update(readFileSync(chinese)).digest('hex')).toBe(
    'b77f1794fe374a0ba1ee1dc458bfaf9349496cbbfc32780c50ba3c5a7ad8e373'
  )
  const synthetic = join(dir, 'speech.aiff')
  const mandarin = host === 'room-zh'
  const words = mandarin
    ? '明天我们需要修复这个问题。'
    : host === 'room-en'
      ? 'We should check the report together before the meeting.'
      : 'Please follow up after the meeting.'
  execFileSync('/usr/bin/say', ['-v', mandarin ? 'Tingting' : 'Samantha', '-o', synthetic, words], {
    timeout: 10000
  })
  function audio(file, skip = 0) {
    const raw = execFileSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      file,
      '-ac',
      '1',
      '-ar',
      '16000',
      '-f',
      'f32le',
      '-'
    ])
    const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
    let end = samples.length
    while (skip < end && Math.abs(samples[skip]) < 0.005) {
      skip++
    }
    while (end > skip && Math.abs(samples[end - 1]) < 0.005) {
      end--
    }
    return raw.subarray(skip * 4, end * 4)
  }
  if (mandarin || host === 'room-en') {
    const speech = audio(synthetic)
    // Exercise the hard limit with uninterrupted English and a natural pause in Mandarin.
    return mandarin
      ? Buffer.concat([Buffer.alloc(8192), speech, Buffer.alloc(96000)])
      : Buffer.concat(Array(8).fill(speech)).subarray(0, 224 * 2048)
  }
  return Buffer.concat([
    Buffer.alloc(16384),
    audio(chinese, 9600),
    Buffer.alloc(5120),
    audio(synthetic),
    Buffer.alloc(96000)
  ])
}

// Live audio is deliberately unreachable here. A pipe stands in for the Swift
// process while the real packet decoder, inference, coach and controller run.
it
  .skipIf(!process.env.LISTENING_REPLAY_CACHE)
  .each(['node', 'electron', 'room', 'room-zh', 'room-en'])(
  '%s replays speech into v3 and interrupts a real decode with zero late events',
  async (host) => {
    const room = host.startsWith('room')
    const runtime = resolve('out/main/listening-runtime')
    const cache = resolve(process.env.LISTENING_REPLAY_CACHE)
    const dir = mkdtempSync(join(tmpdir(), 'listening-replay-'))
    const events = []
    const timings = []
    const captions = []
    const handles = []
    let tap, child, deliver, pipeline, exit
    const widget = vi.fn(async () => {})
    const listening = {
      onAction: () => vi.fn(),
      onReset: () => vi.fn(),
      widget,
      onSpeech: (cb) => {
        deliver = cb
        return vi.fn()
      },
      start: async (input) => {
        pipeline = new ListeningPipeline(input.run, {
          runtime,
          cache,
          bundle: input.bundle,
          mic: room,
          emit: (run, event) => {
            events.push(event)
            deliver(run, event)
            if (event.kind === 'utterance' && event.text.trim()) {
              captions.push(useListening.getState().active?.preview)
            }
          },
          openSpeech: () => {
            child = fork(join(runtime, 'js/speech.cjs'), ['--bench'], {
              cwd: cache,
              execPath:
                host === 'electron'
                  ? backgroundHelper(createRequire(import.meta.url)('electron'))
                  : process.execPath,
              env: { ELECTRON_RUN_AS_NODE: '1', HOME: process.env.HOME },
              serialization: 'json',
              execArgv: [],
              stdio: ['ignore', 'ignore', 'pipe', 'ipc']
            })
            child.on('message', (message) => {
              if (message.kind === 'decoded') {
                timings.push(message)
              }
            })
            handles.push(child)
            return child
          },
          openCapture: () => {
            tap = spawn(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'])
            handles.push(tap)
            return tap
          }
        })
        await pipeline.start()
      },
      control: async (_id, command, run) => {
        if (command === 'pause') {
          return pipeline.pause()
        }
        if (command === 'resume') {
          return pipeline.resume(run)
        }
        exit = pipeline.stop()
        await exit
      }
    }
    vi.stubGlobal('api', { speech: { listening } })
    try {
      const pcm = fixture(cache, dir, host)
      render(createElement(ListeningController))
      await act(async () => {
        beginListening({
          id: 'chat',
          bot: { id: 'demo' },
          source: room ? 'Record all' : 'Replay',
          bundle: room ? recordAllSource : 'com.example.replay',
          mic: room,
          generation: 0,
          ai: null
        })
      })
      async function feed() {
        await vi.waitFor(() => expect(useListening.getState().active?.phase).toBe('waiting'), {
          timeout: 20000
        })
        tap.stdin.write(Buffer.alloc(8))
        if (host === 'electron') {
          // Deliver more than the previous 160-message failure threshold in a single burst.
          const silence = Buffer.alloc(8 + 2048)
          silence.writeUInt32LE(1)
          silence.writeUInt32LE(2048, 4)
          tap.stdin.write(Buffer.concat(Array(256).fill(silence)))
        }
        for (let offset = 0; offset < pcm.length; offset += 2048) {
          const frame = pcm.subarray(offset, offset + 2048)
          const header = Buffer.alloc(8)
          header.writeUInt32LE(room ? 2 : 1)
          header.writeUInt32LE(frame.length, 4)
          if (host === 'room-zh' && offset === 12 * 2048) {
            const app = Buffer.alloc(8 + 2048)
            app.writeUInt32LE(1)
            app.writeUInt32LE(2048, 4)
            for (let i = 0; i < 512; i++) {
              app.writeFloatLE(0.001 * Math.sin(i * i * 0.007), 8 + i * 4)
            }
            tap.stdin.write(app)
          }
          if (host === 'room-en') {
            const silence = Buffer.alloc(8 + frame.length)
            silence.writeUInt32LE(1)
            silence.writeUInt32LE(frame.length, 4)
            tap.stdin.write(silence)
          }
          tap.stdin.write(Buffer.concat([header, frame]))
          await sleep(16)
          if (exit) {
            break
          }
        }
      }
      await act(async () => {
        await feed()
        await vi.waitFor(() => expect(useListening.getState().threads.chat.unread).toBe(1), {
          timeout: 8000
        })
      })
      expect(events.some((e) => e.kind === 'utterance' && !e.final)).toBe(true)
      expect(events.some((e) => e.kind === 'level' && e.level > 0 && e.hearing)).toBe(true)
      expect(
        events.some((e) => e.kind === 'progress' && e.stage === 'starting' && e.bytes === e.total)
      ).toBe(true)
      expect(events.some((e) => e.kind === 'progress' && e.stage === 'downloading')).toBe(false)
      const finals = events.filter((e) => e.kind === 'utterance' && e.final)
      const previews = events.filter((event) => event.kind === 'utterance' && !event.final)
      const durations = previews.map((event) => event.evidence.endMs - event.evidence.startMs)
      expect(previews.every((event) => event.text.trim())).toBe(true)
      expect(durations[0]).toBeGreaterThanOrEqual(480)
      for (const [index, event] of previews.entries()) {
        const previous = previews[index - 1]
        if (previous?.segment === event.segment) {
          expect(event.text).not.toBe(previous.text)
          expect(event.evidence.endMs - previous.evidence.endMs).toBeGreaterThanOrEqual(320)
        }
      }
      if (process.env.LISTENING_BENCH) {
        console.info(
          'Offline timing (ms)',
          JSON.stringify({
            host,
            durations,
            decodes: timings.length,
            maxDecode: Math.max(...timings.map((event) => event.decodeMs)),
            maxFinalQueue: Math.max(
              ...timings.filter((event) => event.final).map((event) => event.queueMs)
            )
          })
        )
      }
      expect(captions[0]).toBeTruthy()
      expect(new Set(captions).size).toBeGreaterThan(1)
      expect(useListening.getState().active.preview).toBe(captions.at(-1))
      const tip = useListening.getState().threads.chat.rows.at(-1).tip
      if (host === 'room-zh') {
        expect(captions.at(-1)).toMatch(/修复|问题/)
        expect(
          finals.some((event) => event.evidence?.overlapFraction > 0 && !event.evidence.echo)
        ).toBe(true)
        expect(tip.reason).toContain('复现')
        expect(tip.draft).toContain('修复')
      } else if (host === 'room-en') {
        expect(captions.at(-1)).toMatch(/we should/i)
        expect(tip.reason).toContain('next step')
        expect(finals).toHaveLength(1)
      } else {
        expect(
          finals.some((e) => /\p{Script=Han}/u.test(e.text) && /follow|meeting/i.test(e.text))
        ).toBe(true)
        expect(tip.reason).toContain('follow-up')
      }
      if (room) {
        expect(finals.every((event) => event.speaker === 'unassigned' && event.roomMic)).toBe(true)
        expect(tip.reason).not.toContain('Speaker unassigned')
        if (host === 'room') {
          expect(tip.task).toContain('action list')
        } else {
          expect(tip.task).toBeUndefined()
        }
        expect(widget).toHaveBeenCalledWith(expect.objectContaining({ source: 'Record all' }))
        if (host === 'room-zh') {
          // The injected nonzero app frame clears the waiting-for-system-audio caption.
          expect(useListening.getState().active.status).toBeUndefined()
        } else {
          expect(useListening.getState().active.status).toContain('Room microphone on')
        }
        expect(useListening.getState().active.settings).toBeUndefined()
        act(() => {
          tap.stderr.emit('data', Buffer.from('AudioPermissionError\n'))
        })
        expect(useListening.getState().active.settings).toBe('screen')
        expect(useListening.getState().active.phase).toBe('live')
      } else {
        expect(tip.task).toContain('action list')
      }
      expect(widget).toHaveBeenLastCalledWith(
        expect.objectContaining({ unread: 1, latest: expect.stringContaining(tip.draft) })
      )
      const old = tap
      act(() => changeListening('chat', 'pause'))
      expect(useListening.getState().active.preview).toBeUndefined()
      await vi.waitFor(() => expect(old.signalCode).toBeTruthy())
      await vi.waitFor(() => expect(child.exitCode).toBe(0), { timeout: 3000 })
      expect(child.signalCode).toBeNull()
      const previous = child
      tap = null
      act(() => changeListening('chat', 'resume'))
      await vi.waitFor(() => expect(useListening.getState().active?.phase).toBe('waiting'), {
        timeout: 20000
      })
      expect(child).not.toBe(previous)
      let delivered
      child.on('message', (m) => {
        if (m.kind === 'decoding' && !exit) {
          delivered = events.length
          changeListening('chat', 'stop')
        }
      })
      await act(async () => {
        await feed()
        await vi.waitFor(() => expect(exit).toBeTruthy(), { timeout: 5000 })
        await exit
        await sleep(300)
      })
      expect(child.exitCode).toBe(0)
      expect(child.signalCode).toBeNull()
      expect(tap.signalCode).toBeTruthy()
      expect(events).toHaveLength(delivered)
      expect(widget).toHaveBeenLastCalledWith(null)
      expect(useListening.getState().active).toBeNull()
    } finally {
      cleanup()
      await pipeline?.stop()
      for (const p of handles) {
        if (p.exitCode === null && p.signalCode === null) {
          p.kill('SIGKILL')
        }
      }
      clearListening()
      vi.unstubAllGlobals()
      rmSync(dir, { recursive: true, force: true })
    }
  },
  45000
)

it('dispatches a synthetic Mandarin lookup under faint unrelated sound and preserves context', async () => {
  vi.useFakeTimers()
  try {
    const filter = new Suppressor()
    const segment = new SegmentEvidence()
    const app = Float32Array.from({ length: 512 }, (_, i) => 0.001 * Math.sin(i * i * 0.007))
    filter.push(app)
    for (let i = 0; i < 32; i++) {
      segment.add(filter.clean(app.map((_, n) => 0.12 * Math.sin(n * 0.21))))
      filter.push(new Float32Array(512))
    }
    const evidence = { ...segment.summary(), track: 'mic', startMs: 0, endMs: 1024 }
    const suggest = vi.fn(async () => ({
      action: 'answer',
      evidence: [suggest.mock.calls.length, suggest.mock.calls.length],
      tip: { direct: true, reason: 'Review the sources.', draft: '', task: 'Do not assign' }
    }))
    const emit = vi.fn()
    const loop = createIntentLoop({ evaluate: suggest, emit, trace: vi.fn(), provisional: false })
    let segmentId = 0
    const hear = (text, evidence) =>
      loop.hear({
        kind: 'utterance',
        speaker: 'unassigned',
        roomMic: true,
        final: true,
        segment: ++segmentId,
        revision: 1,
        text,
        evidence
      })
    // Mandarin fixtures ask for the Moon's diameter, then compare it with Earth's.
    const first = '\u5e2e\u6211\u67e5\u4e00\u4e0b\u6708\u7403\u7684\u76f4\u5f84'
    hear(first, evidence)
    await vi.advanceTimersByTimeAsync(100)
    expect(suggest).toHaveBeenCalledOnce()
    expect(suggest.mock.calls[0][0].queueMs).toBeLessThanOrEqual(150)
    await vi.advanceTimersByTimeAsync(9200)
    hear('\u548c\u5730\u7403\u76f8\u6bd4\u5462')
    await vi.advanceTimersByTimeAsync(100)
    expect(suggest.mock.calls[1][0]).toMatchObject({
      newCount: 1,
      transcript: [{ text: first, uncertain: true, source: 'room-mic' }, { source: 'room-mic' }]
    })
    const commits = emit.mock.calls.flatMap(([event]) => (event.commit ? [event.commit] : []))
    expect(commits).toHaveLength(2)
    expect(commits.every(({ tip }) => !tip.task)).toBe(true)
    loop.dispose()
  } finally {
    vi.useRealTimers()
  }
})
