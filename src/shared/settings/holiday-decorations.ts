export const HOLIDAY_DECORATIONS = ['auto', 'on', 'off'] as const
export type HolidayDecorations = (typeof HOLIDAY_DECORATIONS)[number]

export function normalizeHolidayDecorations(value: unknown): HolidayDecorations {
  return value === 'on' || value === 'off' ? value : 'auto'
}

export function showHolidayDecorations(mode: HolidayDecorations, today: Date): boolean {
  if (mode !== 'auto') {
    return mode === 'on'
  }
  return (
    (today.getMonth() === 11 && today.getDate() >= 15) ||
    (today.getMonth() === 0 && today.getDate() <= 5)
  )
}
