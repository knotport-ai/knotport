import FFT = require('fft.js')

// Whisper Tiny: 400-point periodic Hann, centered with reflection, 160-sample
// stride. Bluestein converts the non-power-of-two DFT to a 1024-point convolution.
const fft = new FFT(1024)
const re = new Float64Array(400)
const im = new Float64Array(400)
const windowed = new Float64Array(400)
const kernel = new Float64Array(2048)
const spectrum = new Float64Array(2048)
for (let i = 0; i < 400; i++) {
  re[i] = Math.cos((Math.PI * i * i) / 400)
  im[i] = Math.sin((Math.PI * i * i) / 400)
  windowed[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 400)
  for (const j of [i, (1024 - i) % 1024]) {
    kernel[j * 2] = re[i]
    kernel[j * 2 + 1] = im[i]
  }
}
fft.transform(spectrum, kernel)

// Area-normalized triangular filters on the Slaney mel scale.
const edges = Array.from({ length: 82 }, (_, i) => {
  const mel = (i * (15 + (27 * Math.log(8)) / Math.log(6.4))) / 81
  return mel < 15 ? (200 * mel) / 3 : 1000 * 6.4 ** ((mel - 15) / 27)
})
const filters = edges.slice(0, 80).map((a, i) => {
  const b = edges[i + 1],
    c = edges[i + 2]
  const weights = []
  for (let j = Math.ceil(a / 40); j * 40 < c; j++) {
    weights.push({ j, w: (2 * Math.min((40 * j - a) / (b - a), (c - 40 * j) / (c - b))) / (c - a) })
  }
  return weights
})

export function features(samples: Float32Array) {
  const audio = new Float32Array(128000)
  const tail = samples.subarray(-audio.length)
  audio.set(tail, audio.length - tail.length)
  let sum = 0,
    squares = 0
  for (const x of audio) {
    sum += x
    squares += x * x
  }
  const mean = sum / audio.length
  const scale = 1 / Math.sqrt(squares / audio.length - mean * mean + 1e-7)
  const x = new Float64Array(2048),
    y = new Float64Array(2048)
  const power = new Float64Array(201)
  const out = new Float32Array(800 * 80)
  let peak = -10
  for (let t = 0; t < 800; t++) {
    x.fill(0)
    for (let i = 0; i < 400; i++) {
      const k = Math.abs(t * 160 + i - 200)
      const v =
        (audio[k < audio.length ? k : 2 * audio.length - 2 - k] - mean) * scale * windowed[i]
      x[2 * i] = v * re[i]
      x[2 * i + 1] = -v * im[i]
    }
    fft.transform(y, x)
    for (let i = 0; i < 2048; i += 2) {
      const a = y[i],
        b = y[i + 1]
      y[i] = a * spectrum[i] - b * spectrum[i + 1]
      y[i + 1] = b * spectrum[i] + a * spectrum[i + 1]
    }
    fft.inverseTransform(x, y)
    for (let i = 0; i <= 200; i++) {
      power[i] = x[2 * i] ** 2 + x[2 * i + 1] ** 2
    }
    for (let band = 0; band < 80; band++) {
      let energy = 0
      for (const { j, w } of filters[band]) {
        energy += w * power[j]
      }
      const value = Math.log10(Math.max(energy, 1e-10))
      out[band * 800 + t] = value
      peak = Math.max(peak, value)
    }
  }
  for (let i = 0; i < out.length; i++) {
    out[i] = (Math.max(out[i], peak - 8) + 4) / 4
  }
  return out
}
