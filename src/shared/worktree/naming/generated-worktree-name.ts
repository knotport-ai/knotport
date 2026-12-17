function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

export function worktreeDateKey(date: Date): string {
  return twoDigits(date.getMonth() + 1) + twoDigits(date.getDate())
}

export function formatGeneratedWorktreeName(dateKey: string, sequence: number): string {
  return `${dateKey}-${twoDigits(sequence)}`
}

// A previous day's branch can receive its first task today. Allow leap day in any year.
const MONTH_LENGTHS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

export function parseGeneratedWorktreeName(
  value: string
): { dateKey: string; sequence: number } | null {
  const match = /^(\d{2})(\d{2})-(0[1-9]|[1-9]\d+)$/.exec(value.trim())
  if (!match) {
    return null
  }
  const lastDay = MONTH_LENGTHS[Number(match[1]) - 1]
  const day = Number(match[2])
  const sequence = Number(match[3])
  if (!lastDay || day < 1 || day > lastDay || !Number.isSafeInteger(sequence)) {
    return null
  }
  return { dateKey: match[1] + match[2], sequence }
}

export function isGeneratedWorktreeName(value: string): boolean {
  return parseGeneratedWorktreeName(value) !== null
}
