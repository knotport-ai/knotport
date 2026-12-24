import { cn } from '@/lib/class-names'
import { isUsageExhausted } from './usage-health-tone'

/** Name · resets in · percent, with the bar on its own line below. */
export const USAGE_ROSTER_GRID =
  'grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1'

/** The bar runs from under the agent name to the row's end. */
export const USAGE_ROSTER_BAR = 'order-last col-span-full ms-[30px] h-[2.5px]'

/** Second lines start under the agent name: 20px icon column + 10px gap. */
export const USAGE_ROSTER_NAME_INDENT = 'ps-[30px]'

export function usageRosterTrackClass(usedPercent: number): string {
  return isUsageExhausted(usedPercent)
    ? 'bg-destructive/20 dark:bg-destructive/30'
    : 'bg-foreground/10'
}

export function usageRosterFillClass(usedPercent: number): string {
  return isUsageExhausted(usedPercent) ? 'bg-destructive/80' : 'bg-foreground/85'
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
