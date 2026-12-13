import React from 'react'
import { ChevronsUpDown } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '../../../store'
import {
  getDisplayedUsagePercentage,
  normalizeUsagePercentageDisplay,
  type UsagePercentageDisplay
} from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { formatBareUsagePercentage } from './usage-percentage-label'
import { usageBarClass, type UsageBarTone } from './usage-health-tone'

/**
 * Track stays neutral; the fill is the displayed %. Only a provider's details card passes
 * tone="health" to color the fill by consumption; everywhere else it stays grey.
 */
export function UsageBar({
  usedPercent,
  display,
  tone = 'plain',
  className,
  trackClassName = 'bg-muted',
  fillClassName
}: {
  usedPercent: number
  display: UsagePercentageDisplay
  tone?: UsageBarTone
  className?: string
  trackClassName?: string
  /** Replaces the tone's fill color. */
  fillClassName?: string
}): React.JSX.Element {
  return (
    <span
      data-usage-bar
      className={cn('block overflow-hidden rounded-full', trackClassName, className)}
    >
      <span
        className={cn(
          'block h-full rounded-full transition-all duration-300',
          fillClassName ?? usageBarClass(usedPercent, tone)
        )}
        style={{ width: `${getDisplayedUsagePercentage(usedPercent, display)}%` }}
      />
    </span>
  )
}

/** Bare "86%" in the surrounding text color; the Used/Left column header names what it counts. */
export function UsageValue({
  usedPercent,
  display,
  className
}: {
  usedPercent: number
  display: UsagePercentageDisplay
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className={cn('tabular-nums', className)}>
      {formatBareUsagePercentage(usedPercent, display, t)}
    </span>
  )
}

export function useUsageDisplayLabel(display: UsagePercentageDisplay): string {
  const t = useTranslate()
  return display === 'used'
    ? t('auto.components.status.bar.UsageDisplayToggle.percentUsed', '% used')
    : t('auto.components.status.bar.UsageDisplayToggle.percentLeft', '% left')
}

/**
 * "% left ⇅" / "% used ⇅" column header that flips the persisted setting Settings also edits.
 * Inside a menu it must be a menu item: Radix menus swallow Tab, so a plain button is unreachable.
 */
export function UsageDisplayToggle({
  asMenuItem = false,
  className
}: {
  asMenuItem?: boolean
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const display = normalizeUsagePercentageDisplay(useAppStore((s) => s.usagePercentageDisplay))
  const setDisplay = useAppStore((s) => s.setUsagePercentageDisplay)
  const label = useUsageDisplayLabel(display)
  const next: UsagePercentageDisplay = display === 'used' ? 'remaining' : 'used'
  const actionLabel =
    next === 'remaining'
      ? t('auto.components.status.bar.UsageDisplayToggle.showRemaining', 'Show remaining usage')
      : t('auto.components.status.bar.UsageDisplayToggle.showUsed', 'Show used usage')
  const content = (
    <>
      {label}
      <ChevronsUpDown aria-hidden="true" className="size-3 text-current opacity-70" />
    </>
  )
  if (!asMenuItem) {
    return (
      <button
        type="button"
        title={actionLabel}
        // Why not aria-label: the accessible name must contain the visible "% left" (WCAG 2.5.3).
        aria-description={actionLabel}
        data-usage-display-toggle={display}
        className={cn(
          'inline-flex h-5 cursor-pointer items-center gap-0.5 rounded-[5px] px-1 text-2xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring',
          className
        )}
        onClick={() => setDisplay(next)}
      >
        {content}
      </button>
    )
  }
  return (
    <DropdownMenuItem
      variant="status-chip"
      title={actionLabel}
      aria-description={actionLabel}
      data-usage-display-toggle={display}
      className={className}
      onSelect={(event) => {
        // Why: keep the menu open so the flipped numbers are visible right away.
        event.preventDefault()
        setDisplay(next)
      }}
    >
      {content}
    </DropdownMenuItem>
  )
}
