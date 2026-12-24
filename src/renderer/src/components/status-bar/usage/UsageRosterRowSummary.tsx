import React from 'react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { formatPrepaidBalanceSummary } from '../../../../../shared/agent-usage/display/prepaid-balance-format'
import {
  getTopScopedSection,
  getUrgentScopedSection,
  getUsageHeadlineSection
} from './usage-headline-sections'
import { formatBareUsagePercentage, formatScopedUsageTitle } from './usage-percentage-label'
import { formatSummaryPoolGroupLabel } from './usage-pool-label'
import { UsageMeterCells, UsageResetCell } from './usage-roster-metrics'
import { STATUS_POPOVER_META_TEXT, STATUS_POPOVER_ROW_TEXT } from '../popover/status-popover-parts'

/**
 * Context a Compact row shows after the plan: the pool its headline measures and a nearly
 * spent Fable/MCP window ("Fable 95%"). Null when there is neither.
 */
export function renderUsageRosterCompactContext(
  p: ProviderRateLimits,
  display: UsagePercentageDisplay,
  t: Translate
): React.ReactNode {
  const headline = getUsageHeadlineSection(p, t)
  const poolLabel = headline
    ? p.provider === 'antigravity' && p.buckets?.length
      ? headline.label
      : formatSummaryPoolGroupLabel(p, headline.window)
    : null
  const scoped = headline ? getUrgentScopedSection(p, t) : null
  if (!poolLabel && !scoped) {
    return null
  }
  return (
    <>
      {poolLabel ? <span title={poolLabel}>{poolLabel}</span> : null}
      {poolLabel && scoped ? <span aria-hidden> · </span> : null}
      {scoped ? (
        <span
          data-usage-scoped-urgent
          title={formatScopedUsageTitle(p, scoped, display, t)}
          className="text-destructive"
        >
          {`${scoped.label} ${formatBareUsagePercentage(scoped.window.usedPercent, display, t)}`}
        </span>
      ) : null}
    </>
  )
}

/** The resets-in, bar and percent cells of a Compact row. */
export function UsageRosterRowSummary({
  p,
  display,
  now
}: {
  p: ProviderRateLimits
  display: UsagePercentageDisplay
  now: number
}): React.JSX.Element {
  const t = useTranslate()
  const headline = getUsageHeadlineSection(p, t)
  if (!headline && p.prepaidBalance) {
    return (
      <span
        data-usage-balance
        className={cn(
          'col-span-2 text-end font-medium tabular-nums text-foreground',
          STATUS_POPOVER_ROW_TEXT
        )}
      >
        {formatPrepaidBalanceSummary(p.prepaidBalance)}
      </span>
    )
  }
  if (!headline) {
    // Why: a Fable/MCP-only reading is still a reading; show it where the value goes, at any level.
    const only = getTopScopedSection(p, t)
    if (!only) {
      return (
        <span
          data-usage-not-checked
          className={cn('col-span-2 text-end text-muted-foreground', STATUS_POPOVER_META_TEXT)}
        >
          {t('auto.components.status.bar.UsageRosterPanel.notChecked', 'Not checked')}
        </span>
      )
    }
    return (
      <>
        <span
          data-usage-scoped-only
          title={formatScopedUsageTitle(p, only, display, t)}
          className={cn('truncate text-end text-muted-foreground', STATUS_POPOVER_META_TEXT)}
        >
          {only.label}
        </span>
        <UsageMeterCells
          usedPercent={only.window.usedPercent}
          display={display}
          valueClassName={cn('font-medium', STATUS_POPOVER_ROW_TEXT)}
        />
      </>
    )
  }
  return (
    <>
      <UsageResetCell
        resetsAt={headline.window.resetsAt}
        usedPercent={headline.window.usedPercent}
        now={now}
      />
      <UsageMeterCells
        usedPercent={headline.window.usedPercent}
        display={display}
        valueClassName={cn('font-medium', STATUS_POPOVER_ROW_TEXT)}
      />
    </>
  )
}
