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
    console.error(error)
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
const previewInterval = 48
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
      if (preview && (pending > speechAckBatch || this.frames.length % previewInterval !== 0)) {
        return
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
      const stream = asr.createStream()
      stream.acceptWaveform({ sampleRate: 16000, samples: audio })
      if (bench) {
        send({ kind: 'decoding' })
      }
      asr.decode(stream)
      const evidence = this.evidence.summary()
      send({
        kind: 'utterance',
        epoch,
        segment: this.segment,
        revision: ++this.revision,
        final: !preview,
        speaker:
          this.track === 'app'
            ? 'remote'
            : evidence.overlapFraction > 0
              ? 'unassigned'
              : 'local-mic',
        evidence: {
          ...evidence,
          track: this.track,
          startMs: this.elapsed - this.frames.length * 32,
          endMs: this.elapsed
        },
        text: asr.getResult(stream).text
      })
      if (preview) {
        return
      }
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
