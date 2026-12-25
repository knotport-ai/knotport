// Money, units and words about numbers. Money is worked out in whole cents, so a split always adds
// back up to its total on every platform.
import { KP_UI_LIMITS } from '../kp-ui-limits'
import { formatKpUiNumber } from './kp-ui-number-format'
import {
  isKpUiNumber,
  listOf,
  roundKpUiHalfAway,
  wholeOf,
  type KpUiFunction
} from './kp-ui-function-values'
import { convertKpUiUnit } from './kp-ui-units'

/** The fixed payment that repays `principal` over `months`, at a yearly rate given as a fraction. */
const payment: KpUiFunction = ([principal, rate, months, perYear]) => {
  if (!isKpUiNumber(principal) || !isKpUiNumber(rate) || rate < 0 || !isKpUiNumber(months)) {
    return null
  }
  const count = Math.trunc(months)
  if (count < 1 || count > 1200) {
    return null
  }
  const periodic = rate / wholeOf(perYear, 1, 365, 12)
  const amount =
    periodic === 0 ? principal / count : (principal * periodic) / (1 - (1 + periodic) ** -count)
  return Number.isFinite(amount) ? roundKpUiHalfAway(amount, 2) : null
}

/** Whole minor units, or null past what a double counts exactly. */
function minorUnits(total: number, scale: number): number | null {
  const units = roundKpUiHalfAway(Math.abs(total) * scale, 0)
  return Number.isSafeInteger(units) ? units : null
}

/**
 * `total` split by `weights` (largest remainder): every share is whole cents, the shares add up to
 * the total exactly, and a cent left over goes to the largest remainder, the earlier on a tie.
 */
const allocate: KpUiFunction = ([total, weightList, digits]) => {
  if (!isKpUiNumber(total)) {
    return null
  }
  const scale = 10 ** wholeOf(digits, 0, 4, 2)
  const units = minorUnits(total, scale)
  const given = listOf(weightList).map((weight) =>
    isKpUiNumber(weight) && weight > 0 ? weight : 0
  )
  if (units === null || given.length === 0) {
    return units === null ? null : []
  }
  const sum = given.reduce((all, weight) => all + weight, 0)
  const weights = sum > 0 && Number.isFinite(sum) ? given : given.map(() => 1)
  const whole = weights.reduce((all, weight) => all + weight, 0)
  const exact = weights.map((weight) => (units * weight) / whole)
  const shares = exact.map(Math.floor)
  const left = units - shares.reduce((all, share) => all + share, 0)
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .toSorted((a, b) => b.remainder - a.remainder || a.index - b.index)
  for (let step = 0; step < Math.max(0, left); step++) {
    const at = order[step % order.length]?.index ?? 0
    shares[at] = (shares[at] ?? 0) + 1
  }
  const sign = total < 0 ? -1 : 1
  return shares.map((share) => (share === 0 ? 0 : (sign * share) / scale))
}

const convert: KpUiFunction = ([value, from, to, rate]) =>
  isKpUiNumber(value) && typeof from === 'string' && typeof to === 'string'
    ? convertKpUiUnit(value, from, to, isKpUiNumber(rate) ? rate : null)
    : null

const SPANS = [
  ['d', 86_400],
  ['h', 3_600],
  ['m', 60],
  ['s', 1]
] as const

/** Seconds as `1h 5m` (the two largest units) or as a `1:05:00` clock. */
const duration: KpUiFunction = ([seconds, style]) => {
  if (!isKpUiNumber(seconds) || Math.abs(seconds) > 1e12) {
    return null
  }
  const sign = seconds < 0 ? '-' : ''
  const total = roundKpUiHalfAway(Math.abs(seconds), 0)
  if (style === 'clock') {
    const hours = Math.floor(total / 3600)
    const minutes = String(Math.floor((total % 3600) / 60))
    const rest = String(total % 60).padStart(2, '0')
    return hours > 0
      ? `${sign}${hours}:${minutes.padStart(2, '0')}:${rest}`
      : `${sign}${minutes}:${rest}`
  }
  let left = total
  const parts = SPANS.flatMap(([unit, size]) => {
    const count = Math.floor(left / size)
    left -= count * size
    return count > 0 ? [`${count}${unit}`] : []
  })
  return parts.length === 0 ? '0s' : `${sign}${parts.slice(0, 2).join(' ')}`
}

/** `3 days`, or `1 person` and `2 people` when the other form is given. */
const plural: KpUiFunction = ([count, one, other]) => {
  if (!isKpUiNumber(count) || typeof one !== 'string') {
    return null
  }
  const word = Math.abs(count) === 1 ? one : typeof other === 'string' ? other : `${one}s`
  return `${formatKpUiNumber(count)} ${word}`.slice(0, KP_UI_LIMITS.stringChars)
}

export const KP_UI_FINANCE_FUNCTIONS: readonly (readonly [string, KpUiFunction])[] = [
  ['payment', payment],
  ['allocate', allocate],
  ['convert', convert],
  ['duration', duration],
  ['plural', plural]
]
