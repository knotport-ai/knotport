import * as ort from 'onnxruntime-node'
import { features } from './features'
import { Suppressor, SegmentEvidence } from './suppression'
const sherpa = require('sherpa-onnx-node')

import { frameSize, speechAckBatch, type SpeechResult } from './listening-protocol'
type Input =
  | { kind: 'stop' }
  | { kind: 'reset'; epoch: number }
  | { kind: 'frame'; epoch: number; track: 'app' | 'mic'; data: string }
function shutdown(error?: Error | null): void {
  if (!process.connected) {
    return
  }
  if (error) {
    console.error('Local speech engine stopped')
    process.exitCode = 1
  }
  // Let Node clean up the ONNX binding before the native runtime's static destructors run.
  process.disconnect!()
}
const send = (result: SpeechResult): void => {
  if (process.connected) {
    process.send!(result)
  }
}
let epoch = 0
let sequence = 0
const bench = process.argv.includes('--bench')
// Each input frame is 32 ms. Bound both Smart Turn deferral and continuous speech.
const turnPause = 7
const silenceLimit = 25
const segmentLimit = 224
const firstPreview = 18
const previewInterval = 12
const options = { intraOpNumThreads: 1, interOpNumThreads: 1, executionProviders: ['cpu'] }
const rate = new ort.Tensor('int64', BigInt64Array.of(16000n), [])

async function start() {
  const vad = await ort.InferenceSession.create('silero.onnx', options)
  const turn = await ort.InferenceSession.create('turn.onnx', options)
  const asr = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      senseVoice: { model: 'model.int8.onnx', language: 'auto', useInverseTextNormalization: 1 },
      tokens: 'tokens.txt',
      numThreads: 2,
      provider: 'cpu'
    }
  })

  // Only one native decode at a time. VAD continues while inference runs.
  // Finals jump ahead of the single replaceable preview slot.
  type Decode = () => Promise<void>
  const finals: Decode[] = []
  let speculative: Decode | undefined
  let busy = false
  function drop(): void {
    send({ kind: 'preview-drop', epoch })
  }
  async function decode(): Promise<void> {
    if (busy) {
      return
    }
    busy = true
    try {
      while (process.connected && (finals.length || speculative)) {
        const next = finals.shift() ?? speculative!
        if (next === speculative) {
          speculative = undefined
        }
        await next()
      }
    } finally {
      busy = false
    }
  }
  class Segmenter {
    private state: ort.Tensor = new ort.Tensor('float32', new Float32Array(256), [2, 1, 128])
    private input = new Float32Array(64 + frameSize)
    private frames: Float32Array[] = []
    private active = false
    private quiet = 0
    private evidence = new SegmentEvidence()
    private elapsed = 0
    private segment = ++sequence
    private revision = 0
    private lastText = ''
    private lastPreview = 0
    private previewToken = 0
    constructor(private track: 'app' | 'mic') {}

    async push(frame: Float32Array, match?: ReturnType<Suppressor['clean']>) {
      this.elapsed += 32
      this.input.copyWithin(0, frameSize)
      this.input.set(frame, 64)
      const result = await vad.run({
        input: new ort.Tensor('float32', this.input, [1, this.input.length]),
        state: this.state,
        sr: rate
      })
      this.state = result.stateN
      const speech = Number(result.output.data[0]) >= (this.active ? 0.35 : 0.5)
      this.frames.push(frame)
      if (!this.active && !speech) {
        if (this.frames.length > 6) {
          this.frames.shift()
        }
        return
      }
      this.active = true
      if (speech && match) {
        this.evidence.add(match)
      }
      this.quiet = speech ? 0 : this.quiet + 1
      const limit = this.frames.length >= segmentLimit || this.quiet >= silenceLimit
      const checkTurn = !limit && this.quiet === turnPause
      const preview = !limit && !checkTurn
      // When decoding falls behind, spend inference time on finals instead of stale previews.
      if (preview) {
        if (
          !speech ||
          this.frames.length <
            (this.lastPreview ? this.lastPreview + previewInterval : firstPreview)
        ) {
          return
        }
        this.lastPreview = this.frames.length
        if (
          pending > speechAckBatch ||
          finals.length ||
          segmentLimit - this.frames.length < previewInterval
        ) {
          return drop()
        }
      }
      const audio = new Float32Array(this.frames.length * frameSize)
      this.frames.forEach((x, i) => audio.set(x, i * frameSize))
      if (checkTurn) {
        const prediction = await turn.run({
          input_features: new ort.Tensor('float32', features(audio), [1, 80, 800])
        })
        const probability = Number(prediction.logits.data[0])
        if (!Number.isFinite(probability)) {
          throw new Error('Invalid Smart Turn result')
        }
        if (probability <= 0.5) {
          return
        }
      }
      const segment = this.segment
      const generation = epoch
      const evidence = this.evidence.summary()
      const endMs = this.elapsed
      const revision = ++this.revision
      const token = ++this.previewToken
      const stale = (): boolean => generation !== epoch || (preview && token !== this.previewToken)
      const queued = performance.now()
      const run = async (): Promise<void> => {
        if (stale()) {
          return drop()
        }
        const stream = asr.createStream()
        stream.acceptWaveform({ sampleRate: 16000, samples: audio })
        if (bench) {
          send({ kind: 'decoding' })
        }
        const started = performance.now()
        const result = await asr.decodeAsync(stream)
        if (bench) {
          send({
            kind: 'decoded',
            final: !preview,
            decodeMs: performance.now() - started,
            queueMs: started - queued
          })
        }
        if (stale()) {
          return drop()
        }
        const text: string = result.text.trim()
        if (preview) {
          if (!text || text === this.lastText) {
            return
          }
          this.lastText = text
        }
        send({
          kind: 'utterance',
          epoch: generation,
          segment,
          revision,
          final: !preview,
          speaker:
            this.track === 'app'
              ? 'remote'
              : evidence.overlapFraction > 0
                ? 'unassigned'
                : 'local-mic',
          evidence: { ...evidence, track: this.track, startMs: endMs - audio.length / 16, endMs },
          text
        })
      }
      if (speculative) {
        speculative = undefined
        drop()
      }
      if (preview) {
        speculative = run
        void decode().catch(shutdown)
        return
      }
      finals.push(run)
      void decode().catch(shutdown)
      this.lastText = ''
      this.lastPreview = 0
      this.segment = ++sequence
      this.revision = 0
      this.frames = []
      this.active = false
      this.evidence = new SegmentEvidence()
      this.quiet = 0
    }
  }

  const fresh = () => ({
    app: new Segmenter('app'),
    mic: new Segmenter('mic'),
    echo: new Suppressor()
  })
  let tracks = fresh()
  async function handle(message: Exclude<Input, { kind: 'stop' }>) {
    if (message.kind === 'reset') {
      speculative = undefined
      finals.length = 0
      tracks = fresh()
      epoch = message.epoch
    } else if (message.epoch === epoch) {
      const raw = Buffer.from(message.data, 'base64')
      if (raw.length !== frameSize * 4) {
        throw new Error('Invalid audio frame')
      }
      const samples = new Float32Array(raw.buffer, raw.byteOffset, frameSize)
      if (message.track === 'app') {
        tracks.echo.push(samples)
        await tracks.app.push(samples)
      } else {
        const match = tracks.echo.clean(samples)
        await tracks.mic.push(match.samples, match)
      }
    }
  }
  let pending = 0
  let processed = 0
  let queue = Promise.resolve()
  process.on('message', (message: Input) => {
    if (message.kind === 'stop') {
      shutdown()
      return
    }
    pending++
    queue = queue
      .then(async () => {
        if (!process.connected) {
          return
        }
        await handle(message)
        pending--
        // The producer limits outstanding messages using completed work, including resets.
        if (++processed === speechAckBatch) {
          processed = 0
          send({ kind: 'processed' })
        }
      })
      .catch(shutdown)
  })
  send({ kind: 'ready' })
}
process.on('error', shutdown)
void start().catch(shutdown)
