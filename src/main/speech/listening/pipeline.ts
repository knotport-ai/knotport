import type { ChildProcess } from 'node:child_process'
import { spawnProcess } from '@knotport/process-host'
import { listeningTrace } from './trace'
import { startSpeechChild } from './speech-child'
import { join } from 'node:path'
import {
  speechAckBatch,
  type ListeningEvent,
  type ListeningFrame,
  type SpeechResult
} from '../../../shared/speech/listening-protocol'
import { recordAllSource } from '../../../shared/speech/listening'
import { encodeSpeechFrame, ListeningMeter, Packets } from './packets'
import { prepareListeningModels } from './models'
import { captureFailure } from './permissions'
import { watchListeningChild } from './watch-child'

type Options = {
  runtime: string
  cache: string
  bundle: string
  mic: boolean
  emit: (run: string, event: ListeningEvent) => void
  openCapture?: () => ChildProcess
  openSpeech?: () => ChildProcess
}

const speechWindow = 8 * speechAckBatch

export class ListeningPipeline {
  trace = listeningTrace()
  private abort = new AbortController()
  private speech?: ReturnType<typeof watchListeningChild>
  private capture?: ReturnType<typeof watchListeningChild>
  private retiring: Promise<void> = Promise.resolve()
  private epoch = 0
  private previews = new Map<string, number>()
  private paused = false
  private backpressure?: object
  private outstanding = 0
  private ready = false
  private live = false
  private systemSignal = false
  private permissionDenied = false
  private meter: ListeningMeter
  private get recordAll(): boolean {
    return this.options.bundle === recordAllSource
  }
  private deadline?: ReturnType<typeof setTimeout>
  private stopped?: Promise<void>
  constructor(
    private run: string,
    private options: Options
  ) {
    this.meter = new ListeningMeter(options.mic)
  }

  private emit(event: ListeningEvent): void {
    if (!this.abort.signal.aborted && (!this.paused || event.kind === 'error')) {
      this.options.emit(this.run, event)
    }
  }

  private fail(reason: string | ReturnType<typeof captureFailure>): void {
    if (this.abort.signal.aborted) {
      return
    }
    this.emit(typeof reason === 'string' ? { kind: 'error', message: reason } : reason)
    void this.stop()
  }

  async start(): Promise<void> {
    if (this.abort.signal.aborted || this.paused) {
      return
    }
    const { cache, runtime, openSpeech } = this.options
    // Start Core Audio consent on Start, even on a cold model cache. Never
    // buffer recordings while the on-device recognizer is being prepared.
    this.trace('preparing')
    this.listen()
    if (this.abort.signal.aborted) {
      return
    }
    const capture = this.capture
    try {
      await prepareListeningModels(cache, this.abort.signal, (progress) => {
        if (capture === this.capture) {
          this.emit(progress)
        }
      })
    } catch {
      if (capture === this.capture) {
        this.fail(
          'Speech models unavailable. Check the network and free disk space, then restart Listening.'
        )
      }
      return
    }
    if (capture !== this.capture || this.abort.signal.aborted) {
      return
    }
    const failure = (): void =>
      this.fail('Local speech stopped. Restart Listening or check the local runtime.')
    try {
      const child = openSpeech?.() ?? startSpeechChild(runtime, cache)
      this.speech = watchListeningChild(child, 'speech', () => {
        if (this.speech?.child === child) {
          failure()
        }
      })
      this.deadline = setTimeout(this.speech.fail, 45000)
      child.on('message', (message: SpeechResult) => {
        if (this.speech?.child !== child || this.abort.signal.aborted || this.paused) {
          return
        }
        if (message.kind === 'processed') {
          this.outstanding -= speechAckBatch
          if (!this.backpressure && this.outstanding < speechWindow) {
            this.capture?.child.stdout?.resume()
          }
        } else if (message.kind === 'ready') {
          clearTimeout(this.deadline)
          this.ready = true
          this.trace('speech-ready')
          try {
            this.send({ kind: 'reset' })
          } catch {
            this.speech.fail()
          }
        } else if (message.kind === 'preview-drop' && message.epoch === this.epoch) {
          this.trace('preview-drop')
        } else if (message.kind === 'utterance' && message.epoch === this.epoch && this.live) {
          const evidence = message.evidence
          const track = evidence?.track ?? message.speaker
          if (!message.final && evidence) {
            const previous = this.previews.get(track)
            this.trace('preview', { cadenceMs: evidence.endMs - (previous ?? evidence.startMs) })
            this.previews.set(track, evidence.endMs)
          }
          if (message.final) {
            this.previews.delete(track)
            this.trace('final', {
              overlap: evidence?.overlapFraction ?? 0,
              gate: evidence?.echo
                ? 'echo'
                : message.speaker === 'unassigned'
                  ? this.recordAll && evidence?.track === 'mic'
                    ? 'overlap'
                    : 'isolated'
                  : 'clean'
            })
          }
          if (evidence?.echo) {
            return
          }
          const room =
            this.recordAll &&
            (message.speaker === 'local-mic' ||
              (message.speaker === 'unassigned' && evidence?.track === 'mic'))
          this.emit(room ? { ...message, speaker: 'unassigned', roomMic: true } : message)
        }
      })
    } catch {
      failure()
    }
  }

  private listen(): void {
    const { runtime, bundle, mic, openCapture } = this.options
    this.permissionDenied = false
    let detail = ''
    try {
      const child =
        openCapture?.() ??
        spawnProcess({
          program: join(runtime, 'listening-capture'),
          args: this.recordAll ? ['--record-all'] : ['--bundle', bundle, ...(mic ? ['--mic'] : [])],
          stdio: ['ignore', 'pipe', 'pipe']
        })
      const current = (): boolean =>
        this.capture?.child === child && !this.paused && !this.abort.signal.aborted
      this.capture = watchListeningChild(child, 'capture', () => {
        if (current()) {
          this.fail(captureFailure(detail))
        }
      })
      child.stderr?.on('data', (chunk) => {
        detail = (detail + chunk.toString()).slice(-2048)
        if (
          current() &&
          this.recordAll &&
          !this.permissionDenied &&
          detail.includes('AudioPermissionError')
        ) {
          this.permissionDenied = true
          if (this.live) {
            this.roomStatus()
          }
        }
      })
      const packets = new Packets(mic, (frame) => this.send(frame), this.recordAll)
      child.stdout?.on('data', (chunk: Buffer) => {
        if (!current()) {
          return
        }
        try {
          packets.push(chunk)
        } catch {
          this.fail(captureFailure(detail))
        }
      })
    } catch {
      this.fail(captureFailure(detail))
    }
  }

  private roomStatus(): void {
    this.emit(
      this.permissionDenied
        ? {
            kind: 'status',
            message: 'Room microphone on. System audio access denied.',
            settings: 'screen'
          }
        : { kind: 'status', message: 'Room microphone on. Waiting for system audio…' }
    )
  }

  private send(frame: ListeningFrame): boolean {
    if (this.abort.signal.aborted || this.paused || !this.speech || !this.ready) {
      return false
    }
    if (frame.kind === 'reset') {
      this.previews.clear()
      this.epoch++
      this.live = false
      this.systemSignal = false
      this.emit({ kind: 'waiting' })
    } else {
      if (!this.live) {
        this.live = true
        this.emit({ kind: 'live' })
        if (this.recordAll) {
          this.roomStatus()
        }
      }
      if (
        this.recordAll &&
        !this.systemSignal &&
        frame.track === 'app' &&
        frame.data.some((x) => x !== 0)
      ) {
        this.permissionDenied = false
        this.systemSignal = true
        this.emit({ kind: 'status', message: '' })
      }
    }
    const level = this.meter.push(frame)
    if (level !== undefined) {
      this.emit({ kind: 'level', level, hearing: this.meter.hearing })
    }
    // IPC writes can drain much faster than inference. Bound queued work to
    // the window plus the remainder of the current capture chunk.
    const speech = this.speech
    const stream = this.capture?.child.stdout
    const input = encodeSpeechFrame(frame, this.epoch)
    this.outstanding++
    const writable = speech.child.send(input, (error) => {
      if (this.speech !== speech) {
        return
      }
      if (error) {
        speech.fail()
      } else if (this.backpressure === input) {
        this.backpressure = undefined
        if (this.outstanding < speechWindow) {
          stream?.resume()
        }
      }
    })
    if (!writable) {
      this.backpressure = input
    }
    if (!writable || this.outstanding >= speechWindow) {
      stream?.pause()
    }
    return true
  }

  private releaseChildren(): Promise<void> {
    clearTimeout(this.deadline)
    const speech = this.speech
    this.speech = undefined
    this.backpressure = undefined
    this.outstanding = 0
    this.ready = false
    const old = this.capture
    this.capture = undefined
    this.live = false
    if (old || speech) {
      this.retiring = Promise.all([old?.stop(), speech?.stop()]).then(() => undefined)
    }
    return this.retiring
  }

  pause(): Promise<void> {
    this.paused = true
    this.epoch++
    return this.releaseChildren()
  }

  async resume(run: string): Promise<void> {
    await this.retiring
    if (!this.paused || this.abort.signal.aborted) {
      return
    }
    this.trace = listeningTrace()
    this.run = run
    this.paused = false
    await this.start()
  }

  stop(): Promise<void> {
    if (!this.stopped) {
      this.abort.abort()
      this.stopped = this.releaseChildren()
    }
    return this.stopped
  }
}
