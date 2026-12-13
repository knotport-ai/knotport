// Audio PCM envelope extraction fallback so sent voice bubbles always display a real speech waveform.

type AudioContextConstructor = typeof AudioContext

function getAudioContextCtor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') {
    return null
  }
  const win = window as unknown as {
    AudioContext?: AudioContextConstructor
    webkitAudioContext?: AudioContextConstructor
  }
  return win.AudioContext ?? win.webkitAudioContext ?? null
}

export function isVoiceWaveformFlatOrSparse(samples: readonly number[], minSamples = 6): boolean {
  if (samples.length < minSamples) {
    return true
  }
  let max = 0
  let min = 1
  for (const sample of samples) {
    if (!Number.isFinite(sample)) {
      continue
    }
    if (sample > max) {
      max = sample
    }
    if (sample < min) {
      min = sample
    }
  }
  return max <= 0.16 || max - min < 0.03
}

/** Extracts normalized amplitude envelope bars directly from decoded PCM channels. */
export function extractVoiceWaveformFromPcmChannels(
  channels: readonly Float32Array[],
  barCount = 32
): number[] {
  if (barCount <= 0) {
    return []
  }
  const totalSamples = channels[0]?.length ?? 0
  if (channels.length === 0 || totalSamples === 0) {
    return Array.from({ length: barCount }, () => 0.14)
  }

  const rawAmps: number[] = []
  let maxAmp = 0
  for (let bar = 0; bar < barCount; bar += 1) {
    const start = Math.floor((bar * totalSamples) / barCount)
    const end = Math.max(start + 1, Math.floor(((bar + 1) * totalSamples) / barCount))
    let peak = 0
    let sumSquares = 0
    let sampleCount = 0
    for (let i = start; i < end && i < totalSamples; i += 1) {
      let mono = 0
      for (const ch of channels) {
        mono += ch[i] ?? 0
      }
      mono /= channels.length
      const abs = Math.abs(mono)
      if (abs > peak) {
        peak = abs
      }
      sumSquares += mono * mono
      sampleCount += 1
    }
    const rms = sampleCount > 0 ? Math.sqrt(sumSquares / sampleCount) : 0
    const amp = Math.max(rms * 2.2, peak * 0.85)
    rawAmps.push(amp)
    if (amp > maxAmp) {
      maxAmp = amp
    }
  }

  if (maxAmp < 0.004) {
    return Array.from({ length: barCount }, () => 0.14)
  }

  const ceiling = Math.max(maxAmp, 0.08)
  return rawAmps.map((amp) => {
    const normalized = Math.max(0, Math.min(1, amp / ceiling))
    const shaped = 0.16 + normalized ** 0.75 * 0.84
    return Math.round(Math.max(0.16, Math.min(1, shaped)) * 1_000) / 1_000
  })
}

export async function extractVoiceWaveformFromAudioBlob(
  blob: Blob,
  barCount = 32
): Promise<number[] | null> {
  const Ctor = getAudioContextCtor()
  if (!Ctor) {
    return null
  }
  const audioContext = new Ctor()
  try {
    const rawBuffer = await blob.arrayBuffer()
    const decoded = await audioContext.decodeAudioData(rawBuffer.slice(0))
    const channels: Float32Array[] = []
    for (let ch = 0; ch < decoded.numberOfChannels; ch += 1) {
      channels.push(decoded.getChannelData(ch))
    }
    return extractVoiceWaveformFromPcmChannels(channels, barCount)
  } catch {
    return null
  } finally {
    await audioContext.close().catch(() => undefined)
  }
}
