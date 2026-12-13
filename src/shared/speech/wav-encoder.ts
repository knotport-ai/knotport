// Pure PCM16 mono WAV encoder & 16kHz resampler shared across renderer and main.

export const VOICE_TRANSCRIPTION_SAMPLE_RATE = 16_000

function mixChannelsToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) {
    return new Float32Array(0)
  }
  const first = channels[0]!
  if (channels.length === 1) {
    return first
  }
  const length = first.length
  const mono = new Float32Array(length)
  const scale = 1 / channels.length
  for (let i = 0; i < length; i += 1) {
    let sum = 0
    for (let ch = 0; ch < channels.length; ch += 1) {
      sum += channels[ch]![i] ?? 0
    }
    mono[i] = sum * scale
  }
  return mono
}

export function downsampleFloat32To16kMono(
  channels: readonly Float32Array[],
  sourceSampleRate: number
): Float32Array {
  const mono = mixChannelsToMono(channels)
  if (mono.length === 0 || !Number.isFinite(sourceSampleRate) || sourceSampleRate <= 0) {
    return new Float32Array(0)
  }
  if (sourceSampleRate === VOICE_TRANSCRIPTION_SAMPLE_RATE) {
    return mono
  }
  const ratio = sourceSampleRate / VOICE_TRANSCRIPTION_SAMPLE_RATE
  const targetLength = Math.max(1, Math.round(mono.length / ratio))
  const output = new Float32Array(targetLength)
  if (ratio > 1) {
    // Box-filter averaging when downsampling to avoid aliasing artifacts in speech formants.
    for (let i = 0; i < targetLength; i += 1) {
      const start = Math.floor(i * ratio)
      const end = Math.min(mono.length, Math.max(start + 1, Math.floor((i + 1) * ratio)))
      let sum = 0
      for (let j = start; j < end; j += 1) {
        sum += mono[j]!
      }
      output[i] = sum / (end - start)
    }
  } else {
    // Linear interpolation when upsampling.
    for (let i = 0; i < targetLength; i += 1) {
      const position = i * ratio
      const lower = Math.floor(position)
      const upper = Math.min(mono.length - 1, lower + 1)
      const fraction = position - lower
      output[i] = mono[lower]! * (1 - fraction) + mono[upper]! * fraction
    }
  }
  return output
}

export function encodePcm16MonoWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const safeRate =
    Number.isFinite(sampleRate) && sampleRate > 0
      ? Math.round(sampleRate)
      : VOICE_TRANSCRIPTION_SAMPLE_RATE
  const dataBytes = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)

  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) {
      bytes[offset + i] = text.charCodeAt(i)
    }
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM format chunk size
  view.setUint16(20, 1, true) // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true) // NumChannels = 1 (mono)
  view.setUint32(24, safeRate, true) // SampleRate
  view.setUint32(28, safeRate * 2, true) // ByteRate = SampleRate * 1 * 16/8
  view.setUint16(32, 2, true) // BlockAlign = 1 * 16/8
  view.setUint16(34, 16, true) // BitsPerSample
  writeAscii(36, 'data')
  view.setUint32(40, dataBytes, true)

  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]!))
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff)
    view.setInt16(44 + i * 2, int16, true)
  }

  return bytes
}

export function encodePcm16MonoWav16k(
  channels: readonly Float32Array[],
  sourceSampleRate: number
): Uint8Array {
  const mono16k = downsampleFloat32To16kMono(channels, sourceSampleRate)
  return encodePcm16MonoWav(mono16k, VOICE_TRANSCRIPTION_SAMPLE_RATE)
}

/** Extracts mono Float32 PCM samples from a 16-bit PCM WAV buffer, or returns null for non-PCM/corrupt input. */
export function decodePcm16WavToFloat32(
  wav: Uint8Array
): { samples: Float32Array; sampleRate: number } | null {
  if (wav.byteLength < 44) {
    return null
  }
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const riff = String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!)
  const wave = String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    return null
  }
  let offset = 12
  let channels = 1
  let sampleRate = VOICE_TRANSCRIPTION_SAMPLE_RATE
  let bitsPerSample = 16
  let audioFormat = 1
  while (offset + 8 <= wav.byteLength) {
    const chunkId = String.fromCharCode(
      wav[offset]!,
      wav[offset + 1]!,
      wav[offset + 2]!,
      wav[offset + 3]!
    )
    const chunkSize = view.getUint32(offset + 4, true)
    const dataOffset = offset + 8
    if (chunkId === 'fmt ' && dataOffset + 16 <= wav.byteLength) {
      audioFormat = view.getUint16(dataOffset, true)
      channels = view.getUint16(dataOffset + 2, true)
      sampleRate = view.getUint32(dataOffset + 4, true)
      bitsPerSample = view.getUint16(dataOffset + 14, true)
    } else if (chunkId === 'data') {
      if (audioFormat !== 1 || bitsPerSample !== 16 || channels < 1) {
        return null
      }
      const availableBytes = Math.min(chunkSize, wav.byteLength - dataOffset)
      const frameBytes = channels * 2
      const frameCount = Math.floor(availableBytes / frameBytes)
      const samples = new Float32Array(frameCount)
      for (let i = 0; i < frameCount; i += 1) {
        let sum = 0
        for (let ch = 0; ch < channels; ch += 1) {
          sum += view.getInt16(dataOffset + i * frameBytes + ch * 2, true) / 0x8000
        }
        samples[i] = sum / channels
      }
      return { samples, sampleRate }
    }
    offset = dataOffset + chunkSize + (chunkSize % 2)
  }
  return null
}
