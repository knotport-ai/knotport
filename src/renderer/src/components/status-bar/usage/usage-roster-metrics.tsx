import React from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import type { UsageSection } from './usage-headline-sections'
import { UsageBar, UsageValue } from './usage-meter'
import {
  formatLocalizedResetDuration,
  formatResetAtTooltip,
  formatResetsInCaption,
  validResetAt
} from './usage-reset-caption'
import {
  USAGE_ROSTER_GRID,
  USAGE_ROSTER_NAME_INDENT,
  usageRosterFillClass,
  usageRosterResetClass,
  usageRosterTrackClass,
  usageRosterValueClass
} from './usage-roster-layout'
import { STATUS_POPOVER_META_TEXT } from '../popover/status-popover-parts'

/** Countdown cell ("6d 4h") with the absolute reset time on hover. Empty when the window has no reset. */
export function UsageResetCell({
  resetsAt,
  usedPercent,
  now,
  className
}: {
  resetsAt: number | null | undefined
  usedPercent: number
  now: number
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const at = validResetAt(resetsAt)
  if (at === null) {
    return <span aria-hidden />
  }
  const label =
    formatLocalizedResetDuration(at, now, intlLocale) ??
    t('auto.components.status.bar.InlineUsageBars.now', 'now')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-usage-reset
          aria-label={formatResetsInCaption(at, now, intlLocale, t) ?? undefined}
          className={usageRosterResetClass(usedPercent, cn(STATUS_POPOVER_META_TEXT, className))}
        >
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {formatResetAtTooltip(at, intlLocale, t)}
      </TooltipContent>
    </Tooltip>
  )
}

/** Bar and percent cells; a spent window shows a red-tinted track and a red value, not an empty bar. */
export function UsageMeterCells({
  usedPercent,
  display,
  valueClassName
}: {
  usedPercent: number
  display: UsagePercentageDisplay
  valueClassName?: string
}): React.JSX.Element {
  return (
    <>
      <UsageBar
        usedPercent={usedPercent}
        display={display}
        className="h-1 w-full"
        trackClassName={usageRosterTrackClass(usedPercent)}
        fillClassName={usageRosterFillClass(usedPercent)}
      />
      <UsageValue
        usedPercent={usedPercent}
        display={display}
        className={usageRosterValueClass(usedPercent, valueClassName)}
      />
    </>
  )
}

/** One Detailed window line, aligned to the roster columns under the agent name. */
export function DetailMetric({
  section,
  label,
  display,
  now,
  title
}: {
  section: UsageSection
  label: string
  display: UsagePercentageDisplay
  now: number
  title?: string
}): React.JSX.Element {
  return (
    <span
      data-usage-window={section.label}
      title={title}
      className={cn(USAGE_ROSTER_GRID, USAGE_ROSTER_NAME_INDENT, 'h-5')}
    >
      <span className={cn('truncate text-muted-foreground', STATUS_POPOVER_META_TEXT)}>
        {label}
      </span>
      <UsageResetCell
        resetsAt={section.window.resetsAt}
        usedPercent={section.window.usedPercent}
        now={now}
        className="text-2xs"
      />
      <UsageMeterCells
        usedPercent={section.window.usedPercent}
        display={display}
        valueClassName={STATUS_POPOVER_META_TEXT}
      />
    </span>
  )
}
