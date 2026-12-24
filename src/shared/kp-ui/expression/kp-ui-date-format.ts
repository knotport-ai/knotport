// Dates are plain calendar days, worked out in UTC, so they print the same on every device.

const DAY = 86_400_000
const PATTERN = /YYYY|MM|DD|M|D/g

/** The day `text` starts with, as `2026-03-01`, in days since 1970; null for anything else. */
export function readKpUiDay(text: string): number | null {
  const [, year, month, day] = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text.trim()) ?? []
  const time = Date.UTC(Number(year), Number(month) - 1, Number(day))
  return Number.isFinite(time) ? time / DAY : null
}

/** `days` after `start`, printed by a pattern such as `M/D` or `YYYY-MM-DD`. */
export function formatKpUiDate(start: string, days: number, pattern = 'M/D'): string | null {
  const first = readKpUiDay(start)
  const date = new Date(((first ?? Number.NaN) + Math.round(days)) * DAY)
  if (Number.isNaN(date.getTime())) {
    return null
  }
  const month = String(date.getUTCMonth() + 1)
  const day = String(date.getUTCDate())
  return pattern.slice(0, 40).replace(PATTERN, (part) => {
    switch (part) {
      case 'YYYY':
        return String(date.getUTCFullYear())
      case 'MM':
        return month.padStart(2, '0')
      case 'M':
        return month
      case 'DD':
        return day.padStart(2, '0')
      default:
        return day
    }
  })
}
