import { frameSize } from './listening-protocol'
export function energy(x: Float32Array) {
  let sum = 0
  for (const v of x) {
    sum += v * v
  }
  return sum
}

// Estimate a delayed, scaled copy of the app track. Hold attribution through
// overlapping speech and the echo tail, even when the projection fails.
export class Suppressor {
  private ref = new Float32Array(9 * frameSize)
  private hold = 0

  push(frame: Float32Array) {
    this.ref.copyWithin(0, frameSize)
    this.ref.set(frame, this.ref.length - frameSize)
    this.hold = energy(frame) > frameSize * 1e-7 ? 12 : Math.max(0, this.hold - 1)
  }

  clean(mic: Float32Array) {
    const uncertain = this.hold > 0
    const power = energy(mic)
    if (!uncertain || power < 1e-8) {
      return { samples: mic, uncertain, correlation: 0, power, residual: power }
    }
    let best = 0,
      lag = 0,
      gain = 0
    const end = this.ref.length - frameSize
    // Subsample the dot products, not the candidate delays.
    for (let start = 0; start <= end; start++) {
      let xy = 0,
        xx = 0
      for (let i = 0; i < frameSize; i += 4) {
        const x = this.ref[start + i]
        xy += x * mic[i]
        xx += x * x
      }
      const score = (xy * xy) / (xx + 1e-10)
      if (score > best) {
        best = score
        lag = start
      }
    }
    let xy = 0,
      xx = 0
    for (let i = 0; i < frameSize; i++) {
      const x = this.ref[lag + i]
      xy += x * mic[i]
      xx += x * x
    }
    if (xy * xy > 0.36 * xx * power && xx > 1e-8) {
      gain = xy / xx
    }
    const samples = mic.map((v, i) => v - gain * this.ref[lag + i])
    const correlation = xx > 1e-8 ? Math.min(1, Math.abs(xy) / Math.sqrt(xx * power)) : 0
    return { samples, uncertain, correlation, power, residual: energy(samples) }
  }
}

/** Aggregate aligned reference matches only during voiced frames. Quiet tails
 * and unrelated system sounds must not veto a whole microphone segment. */
export class SegmentEvidence {
  private voiced = 0
  private overlap = 0
  private power = 0
  private residual = 0
  private correlated = 0

  add(frame: ReturnType<Suppressor['clean']>) {
    this.voiced++
    if (frame.uncertain) {
      this.overlap++
    }
    this.power += frame.power
    this.residual += frame.residual
    this.correlated += frame.correlation * frame.power
  }

  summary() {
    const overlapFraction = this.overlap / Math.max(1, this.voiced)
    const correlation = this.power ? this.correlated / this.power : 0
    const residualFraction = this.power ? Math.min(1, this.residual / this.power) : 1
    return {
      overlapFraction,
      correlation,
      residualFraction,
      echo: overlapFraction >= 0.85 && correlation >= 0.97 && residualFraction < 0.06
    }
  }
}
