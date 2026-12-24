// The brief tint on the row a jump landed on.
const FLASH_MS = 1200
const timers = new WeakMap<HTMLElement, number>()

export function flashTimelineRow(row: HTMLElement | null): void {
  if (!row) {
    return
  }
  window.clearTimeout(timers.get(row))
  row.setAttribute('data-timeline-flash', '')
  timers.set(
    row,
    window.setTimeout(() => row.removeAttribute('data-timeline-flash'), FLASH_MS)
  )
}
