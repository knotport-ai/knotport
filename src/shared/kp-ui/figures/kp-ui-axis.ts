export type KpUiInterval = readonly [from: number, to: number]
export type KpUiTick = { readonly at: number; readonly label: string }

const NICE = [1, 2, 2.5, 5, 10]

/** A step people count in that splits `length` into at most `parts`. */
function niceStep(length: number, parts: number): number {
  const rough = Math.abs(length) / parts
  const size = 10 ** Math.floor(Math.log10(rough))
  return (NICE.find((step) => step * size >= rough * 0.999) ?? 10) * size
}

/** Round values inside the interval, in order. */
export function kpUiTicks([from, to]: KpUiInterval, parts: number): number[] {
  const low = Math.min(from, to)
  const high = Math.max(from, to)
  const step = niceStep(high - low, parts)
  if (!Number.isFinite(step) || step <= 0) {
    return []
  }
  const first = Math.ceil(low / step - 1e-6)
  const last = Math.floor(high / step + 1e-6)
  return Array.from({ length: Math.min(20, last - first + 1) }, (_, index) =>
    Number(((first + index) * step).toPrecision(12))
  )
}

/** An interval that holds the values, starts at zero when they allow it, and ends on a round one. */
export function kpUiValueInterval(values: readonly number[]): KpUiInterval {
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  if (low === high) {
    return [0, 1]
  }
  const step = niceStep(high - low, 4)
  return [Math.floor(low / step + 1e-6) * step, Math.ceil(high / step - 1e-6) * step]
}

/** A number for an axis, with only the decimals its step needs. */
export function printKpUiTick(value: number, unit: string | null): string {
  const digits = (String(value).split('.')[1] ?? '').slice(0, 3)
  const [whole = '0'] = Math.abs(value).toFixed(0).split('.')
  const grouped = Number.isInteger(value)
    ? whole.replace(/\B(?=(?:\d{3})+$)/g, ',')
    : Math.abs(value).toFixed(digits.length)
  const joined = unit === null ? '' : /^[%\u00B0\u2030]/.test(unit) ? unit : ` ${unit}`
  return `${value < 0 ? '-' : ''}${grouped}${joined}`
}
