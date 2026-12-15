import { frameSize, type ListeningFrame } from '../../../shared/speech/listening-protocol'

const bytes = frameSize * 4
const skewLimit = 32000

// Combine the louder track of each pair over two 32 ms frames. Only a
// normalized meter value crosses into the UI, never the capture buffers.
export class ListeningMeter {
  private peakPower = 0
  private count = 0
  private last = 0
  private hold = 0
  get hearing(): boolean {
    return this.hold > 0
  }

  constructor(private withMic: boolean) {}

  push(frame: ListeningFrame): number | undefined {
    if (frame.kind === 'reset') {
      this.peakPower = this.count = this.last = this.hold = 0
      return 0
    }
    let power = 0
    for (const sample of frame.data) {
      power += sample * sample
    }
    if (Number.isFinite(power)) {
      this.peakPower = Math.max(this.peakPower, power / frame.data.length)
    }
    if (this.withMic && frame.track === 'app') {
      return
    }
    this.count++
    if (this.count < 2) {
      return
    }
    // Map RMS from -50 to -14 dBFS into the useful range of a small icon.
    const db = 20 * Math.log10(Math.sqrt(this.peakPower))
    const level = Math.min(1, Math.max(0, (db + 50) / 36))
    this.peakPower = this.count = 0
    const hearing = this.hearing
    this.hold = db > -42 ? 6 : Math.max(0, this.hold - 1)
    if (level !== this.last || hearing !== this.hearing) {
      this.last = level
      return level
    }
    return undefined
  }
}

class Track {
  private data = Buffer.alloc(skewLimit + bytes)
  length = 0
  append(input: Buffer): void {
    if (this.length + input.length > this.data.length) {
      throw new Error('Track skew exceeds 500 ms')
    }
    input.copy(this.data, this.length)
    this.length += input.length
  }
  take(): Float32Array {
    const pcm = new Float32Array(frameSize)
    this.data.copy(Buffer.from(pcm.buffer), 0, 0, bytes)
    this.length -= bytes
    this.data.copyWithin(0, bytes, bytes + this.length)
    return pcm
  }
}

// Little-endian UInt32 track, UInt32 payload size, mono Float32 samples.
export class Packets {
  private wire = Buffer.alloc(0)
  private app = new Track()
  private mic = new Track()
  private micSinceApp = 0
  private appTail = 0
  constructor(
    private withMic: boolean,
    private send: (frame: ListeningFrame) => boolean,
    private recordAll = false
  ) {}
  push(chunk: Buffer): void {
    this.wire = Buffer.concat([this.wire, chunk])
    while (this.wire.length >= 8) {
      const id = this.wire.readUInt32LE(0)
      const length = this.wire.readUInt32LE(4)
      if (
        id > 2 ||
        length % 4 ||
        length > 262144 ||
        (!id && length) ||
        (id === 2 && !this.withMic)
      ) {
        throw new Error('Unexpected capture packet')
      }
      if (this.wire.length < 8 + length) {
        break
      }
      const data = this.wire.subarray(8, 8 + length)
      this.wire = this.wire.subarray(8 + length)
      if (!id) {
        this.app.length = this.mic.length = 0
        this.micSinceApp = this.appTail = 0
        this.send({ kind: 'reset' })
        continue
      }
      const target = id === 1 ? this.app : this.mic
      for (let offset = 0; offset < length; offset += bytes) {
        target.append(data.subarray(offset, offset + bytes))
        if (this.recordAll) {
          if (target.length >= bytes) {
            this.sendRoomFrame(target)
          }
          continue
        }
        // Match by sample count. Always deliver the app reference before the microphone.
        if (this.app.length >= bytes && (!this.withMic || this.mic.length >= bytes)) {
          this.send({ kind: 'frame', track: 'app', data: this.app.take() })
          if (this.withMic) {
            this.send({ kind: 'frame', track: 'mic', data: this.mic.take() })
          }
        }
        if (target.length > skewLimit) {
          throw new Error('Track skew exceeds 500 ms')
        }
      }
    }
  }

  private sendRoomFrame(target: Track): void {
    // Either callback can arrive first. Never hold mic samples for the global tap.
    if (target === this.app) {
      this.micSinceApp = 0
      this.appTail = 40
      this.send({ kind: 'frame', track: 'app', data: target.take() })
      return
    }
    // If a previously active tap stops delivering callbacks, age out its echo
    // reference and finish its last turn. Allow for normal callback batching.
    if (this.appTail && ++this.micSinceApp > 4) {
      this.appTail--
      this.send({ kind: 'frame', track: 'app', data: new Float32Array(frameSize) })
    }
    this.send({ kind: 'frame', track: 'mic', data: target.take() })
  }
}

export function encodeSpeechFrame(frame: ListeningFrame, epoch: number) {
  // Electron and the packaged Node interpreter can have incompatible V8
  // serialization versions. JSON carries the exact PCM bytes across both.
  const input =
    frame.kind === 'reset'
      ? frame
      : {
          ...frame,
          data: Buffer.from(
            frame.data.buffer,
            frame.data.byteOffset,
            frame.data.byteLength
          ).toString('base64')
        }
  return { ...input, epoch }
}
