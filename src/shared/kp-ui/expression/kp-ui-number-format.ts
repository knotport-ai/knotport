// Formatting is defined by this algorithm rather than a locale API, so every platform prints the same text.

const NOTHING = '\u2014'
/** From here on a double's digits are noise, and `toFixed` starts to answer with an exponent. */
const LARGEST_FORMATTED = 1e15

function grouped(value: number, digits: number): string {
  const [whole = '0', fraction] = Math.abs(value).toFixed(digits).split('.')
  const groups = whole.replace(/\B(?=(?:\d{3})+$)/g, ',')
  return fraction ? `${groups}.${fraction}` : groups
}

function withSign(value: number, digits: number, prefix = '', suffix = ''): string {
  const negative = value < 0 && Number(Math.abs(value).toFixed(digits)) !== 0
  return `${negative ? '-' : ''}${prefix}${grouped(value, digits)}${suffix}`
}

const COMPACT_UNITS = [
  { size: 1, suffix: '', digits: 0 },
  { size: 1e3, suffix: 'K', digits: 1 },
  { size: 1e6, suffix: 'M', digits: 1 },
  { size: 1e9, suffix: 'B', digits: 1 },
  { size: 1e12, suffix: 'T', digits: 1 }
] as const

function compact(value: number): string {
  // 999,960 rounds to 1000.0K, so the unit is chosen by what would be printed.
  const unit =
    COMPACT_UNITS.find(
      ({ size, digits }) => Number((Math.abs(value) / size).toFixed(digits)) < 1000
    ) ?? COMPACT_UNITS[4]
  return withSign(value / unit.size, unit.digits, '', unit.suffix)
}

export function formatKpUiNumber(value: number, style = ''): string {
  if (!Number.isFinite(value) || Math.abs(value) >= LARGEST_FORMATTED) {
    return NOTHING
  }
  switch (style) {
    case 'int':
      return withSign(value, 0)
    case 'usd':
      return withSign(value, 0, '$')
    case 'usd2':
      return withSign(value, 2, '$')
    case 'pct':
      return withSign(value * 100, 0, '', '%')
    case 'pct1':
      return withSign(value * 100, 1, '', '%')
    case 'compact':
      return compact(value)
    case '0.0':
      return withSign(value, 1)
    case '0.00':
      return withSign(value, 2)
    default:
      return withSign(value, Number.isInteger(value) ? 0 : 1)
  }
}

/** `value` with exactly `digits` decimals, with or without `,` between thousands. */
export function printKpUiFixed(value: unknown, digits: unknown, groups: boolean): string {
  if (typeof value !== 'number' || !(Math.abs(value) < LARGEST_FORMATTED)) {
    return NOTHING
  }
  const places = typeof digits === 'number' ? Math.min(6, Math.max(0, Math.trunc(digits) || 0)) : 0
  const printed = withSign(value, places)
  return groups ? printed : printed.replaceAll(',', '')
}

export { NOTHING as KP_UI_NOTHING }
