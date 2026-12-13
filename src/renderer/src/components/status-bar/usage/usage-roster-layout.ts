import { cn } from '@/lib/class-names'
import { isUsageExhausted } from './usage-health-tone'

/** Name · resets in · bar · percent. Rows, window lines and the column header share it so columns align. */
export const USAGE_ROSTER_GRID =
  'grid grid-cols-[minmax(0,1fr)_3rem_2.5rem_2.25rem] items-center gap-x-1.5'

/** Window lines start under the agent name: 18px icon tile + 8px gap. */
export const USAGE_ROSTER_NAME_INDENT = 'ps-[26px]'

export function usageRosterTrackClass(usedPercent: number): string {
  return isUsageExhausted(usedPercent)
    ? 'bg-destructive/20 dark:bg-destructive/30'
    : 'bg-foreground/10'
}

export function usageRosterFillClass(usedPercent: number): string {
  return isUsageExhausted(usedPercent) ? 'bg-destructive/80' : 'bg-foreground/45'
}

export function usageRosterValueClass(usedPercent: number, className?: string): string {
  return cn(
    'text-end tabular-nums',
    isUsageExhausted(usedPercent) ? 'text-destructive' : 'text-foreground',
    className
  )
}

/** A spent window's reset is the one number that matters, so it leaves the muted tone. */
export function usageRosterResetClass(usedPercent: number, className?: string): string {
  return cn(
    'truncate text-end tabular-nums',
    isUsageExhausted(usedPercent) ? 'text-foreground' : 'text-muted-foreground',
    className
  )
}
