// Small, dependency-free statistics for paired, task-clustered arm comparisons: Student t
// quantiles, paired mean intervals, the exact one-sided McNemar test, and geometric-mean ratio
// intervals on log costs.

const LANCZOS = [
  676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
]

function logGamma(x) {
  if (x < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x)
  }
  const shifted = x - 1
  let sum = 0.99999999999980993
  LANCZOS.forEach((coefficient, index) => {
    sum += coefficient / (shifted + index + 1)
  })
  const t = shifted + LANCZOS.length - 0.5
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(sum)
}

// Continued fraction for the regularized incomplete beta function (modified Lentz).
function betaContinuedFraction(a, b, x) {
  const tiny = 1e-300
  let c = 1
  let d = 1 - ((a + b) * x) / (a + 1)
  d = Math.abs(d) < tiny ? tiny : d
  d = 1 / d
  let h = d
  for (let m = 1; m <= 300; m += 1) {
    const m2 = 2 * m
    let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2))
    d = 1 + aa * d
    d = Math.abs(d) < tiny ? tiny : d
    c = 1 + aa / c
    c = Math.abs(c) < tiny ? tiny : c
    d = 1 / d
    h *= d * c
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1))
    d = 1 + aa * d
    d = Math.abs(d) < tiny ? tiny : d
    c = 1 + aa / c
    c = Math.abs(c) < tiny ? tiny : c
    d = 1 / d
    const delta = d * c
    h *= delta
    if (Math.abs(delta - 1) < 1e-14) {
      break
    }
  }
  return h
}

function regularizedIncompleteBeta(x, a, b) {
  if (x <= 0) {
    return 0
  }
  if (x >= 1) {
    return 1
  }
  const front = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  )
  return x < (a + 1) / (a + b + 2)
    ? (front * betaContinuedFraction(a, b, x)) / a
    : 1 - (front * betaContinuedFraction(b, a, 1 - x)) / b
}

/** Student t cumulative distribution function. */
export function studentTCdf(t, df) {
  if (!Number.isFinite(t)) {
    return t > 0 ? 1 : 0
  }
  const tail = 0.5 * regularizedIncompleteBeta(df / (df + t * t), df / 2, 0.5)
  return t >= 0 ? 1 - tail : tail
}

/** Student t quantile by bisection; accurate to well below reporting precision. */
export function studentTQuantile(probability, df) {
  if (!(probability > 0 && probability < 1) || !(df > 0)) {
    throw new RangeError(`Invalid t quantile request p=${probability} df=${df}`)
  }
  let low = -1e4
  let high = 1e4
  for (let iteration = 0; iteration < 200; iteration += 1) {
    const middle = (low + high) / 2
    if (studentTCdf(middle, df) < probability) {
      low = middle
    } else {
      high = middle
    }
  }
  return (low + high) / 2
}

function round(value, digits = 6) {
  return Number(value.toFixed(digits))
}

/**
 * Mean of paired per-task differences with a two-sided t interval at `confidence` (0.95 gives
 * a one-sided 0.025 test at either bound). Null bounds when fewer than two tasks pair.
 */
export function pairedMeanInterval(differences, { confidence = 0.95 } = {}) {
  const values = differences.filter((value) => Number.isFinite(value))
  const n = values.length
  if (n === 0) {
    return { n, mean: null, sd: null, ciLower: null, ciUpper: null, pOneSided: null }
  }
  const mean = values.reduce((sum, value) => sum + value, 0) / n
  if (n < 2) {
    return { n, mean: round(mean), sd: null, ciLower: null, ciUpper: null, pOneSided: null }
  }
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1)
  const sd = Math.sqrt(variance)
  const se = sd / Math.sqrt(n)
  const critical = studentTQuantile(1 - (1 - confidence) / 2, n - 1)
  // A zero-variance sample is exact: the interval collapses onto the mean.
  const pOneSided = se === 0 ? (mean > 0 ? 0 : 1) : 1 - studentTCdf(mean / se, n - 1)
  return {
    n,
    mean: round(mean),
    sd: round(sd),
    ciLower: round(mean - critical * se),
    ciUpper: round(mean + critical * se),
    pOneSided: round(pOneSided, 8)
  }
}

function logBinomial(n, k) {
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1)
}

/**
 * Exact one-sided McNemar test that the candidate wins more discordant tasks: P(X >= wins)
 * for X ~ Binomial(wins + losses, 1/2).
 */
export function exactMcNemarOneSided(candidateOnly, baselineOnly) {
  const n = candidateOnly + baselineOnly
  if (n === 0) {
    return 1
  }
  let p = 0
  for (let k = candidateOnly; k <= n; k += 1) {
    p += Math.exp(logBinomial(n, k) - n * Math.LN2)
  }
  return round(Math.min(1, p), 8)
}

/**
 * Geometric-mean ratio of candidate over baseline costs across paired tasks, with a t interval
 * on the mean log ratio. Tasks without a positive cost on both sides are left out.
 */
export function geometricMeanRatioInterval(pairs, { confidence = 0.95 } = {}) {
  const logs = pairs
    .filter(({ candidate, baseline }) => candidate > 0 && baseline > 0)
    .map(({ candidate, baseline }) => Math.log(candidate / baseline))
  if (logs.length === 0) {
    return null
  }
  const interval = pairedMeanInterval(logs, { confidence })
  const exp = (value) => (value === null ? null : round(Math.exp(value)))
  return {
    tasks: interval.n,
    geometricMean: exp(interval.mean),
    ciLower: exp(interval.ciLower),
    ciUpper: exp(interval.ciUpper)
  }
}
