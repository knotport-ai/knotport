import React from 'react'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import { summarizeAutomationRunUsage } from '../../../../../shared/automations/history/automation-usage-summary'
import { formatAutomationDateTime, formatAutomationRelativeTime } from '../automation-page-parts'
import { getLocalAutomationLastRunSnapshot } from '../listing/automation-list-last-run'
import { automationNextRunDisplay } from './automation-when-label'
import type { AutomationLastRunTone } from '../../../../../shared/automation-last-run'
import { formatAutomationCost, formatAutomationTokens } from '../runs/automation-usage-model'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { StatusBadge, type StatusBadgeTone } from '@/components/ui/status-badge'
import { AutomationPropertyCard, type AutomationProperty } from './AutomationPropertyCard'

const LAST_RUN_BADGE_TONE: Record<AutomationLastRunTone, StatusBadgeTone> = {
  failed: 'error',
  succeeded: 'success',
  running: 'neutral',
  skipped: 'neutral',
  never: 'neutral',
  unknown: 'neutral'
}

/** A 12.5px value with its quiet 11.5px detail on the same line. */
function ValueWithDetail({
  value,
  detail
}: {
  value: React.ReactNode
  detail?: string | null
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-2 tabular-nums">
      <span className="flex shrink-0 items-center">{value}</span>
      {detail ? (
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={detail}>
          {detail}
        </span>
      ) : null}
    </span>
  )
}

/** The Status card: what happened last, what happens next, and what it has cost when known. */
export function AutomationDetailHealth({
  automation,
  runs,
  latestRun,
  now,
  runsUnavailable = false,
  onOpenRun,
  plain = false
}: {
  automation: Automation
  runs: AutomationRun[]
  /** The history read failed: spend is unknown, not zero. */
  runsUnavailable?: boolean
  latestRun: AutomationRun | undefined
  now: number
  onOpenRun?: (run: AutomationRun) => void
  /** Rows on the page's own surface under the Status label, without the tonal card. */
  plain?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()

  const lastRun = getLocalAutomationLastRunSnapshot(automation, latestRun, t)
  // The snapshot uses the run's listed time (its slot), the same time the list and rows show.
  const lastRunAt = lastRun.at
  const lastRunRelative = formatAutomationRelativeTime(lastRunAt, now, t, intlLocale)
  const lastRunWhen = lastRunAt ? formatAutomationDateTime(lastRunAt, t, intlLocale) : null
  const lastRunValue =
    lastRun.tone === 'never'
      ? t('auto.components.automations.AutomationDetail.notRunYet', 'Not run yet')
      : lastRun.statusLabel || lastRunRelative || formatAutomationDateTime(null, t, intlLocale)
  const lastRunDetail =
    lastRun.tone === 'never'
      ? null
      : lastRun.statusLabel && lastRunRelative && lastRunWhen
        ? `${lastRunRelative} · ${lastRunWhen}`
        : lastRunWhen
  const lastRunContent = (
    <ValueWithDetail
      value={
        lastRun.tone === 'never' ? (
          lastRunValue
        ) : (
          <StatusBadge tone={LAST_RUN_BADGE_TONE[lastRun.tone]} busy={lastRun.tone === 'running'}>
            {lastRunValue}
          </StatusBadge>
        )
      }
      detail={lastRunDetail}
    />
  )

  const nextRun = automationNextRunDisplay(automation, now, t, intlLocale)
  const nextRunDetail = nextRun.scheduledAt
    ? formatAutomationDateTime(nextRun.scheduledAt, t, intlLocale)
    : null

  const usage = summarizeAutomationRunUsage(runs)
  const hasUsage = usage.knownRuns > 0
  // Why: stale totals after a failed refresh, or none reported, say nothing worth a row.
  const showUsage = hasUsage && !runsUnavailable
  const usageDetail = showUsage
    ? t(
        'auto.components.automations.AutomationDetail.usageDetail',
        '{{tokens}} tokens · {{known}}/{{count}} runs reported',
        {
          tokens: formatAutomationTokens(usage.totalTokens, intlLocale),
          known: usage.knownRuns,
          count: runs.length,
          defaultValue_one: '{{tokens}} tokens · {{known}}/{{count}} run reported'
        }
      )
    : null

  const properties: AutomationProperty[] = [
    {
      key: 'lastRun',
      label: t('auto.components.automations.AutomationDetail.a7c312430d', 'Last run'),
      value:
        latestRun && onOpenRun ? (
          <button
            type="button"
            onClick={() => onOpenRun(latestRun)}
            className="-mx-1.5 -my-0.5 flex max-w-[calc(100%+0.75rem)] min-w-0 rounded-md px-1.5 py-0.5 text-start transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {lastRunContent}
          </button>
        ) : (
          lastRunContent
        )
    },
    {
      key: 'nextRun',
      label: t('auto.components.automations.AutomationDetail.578ff46987', 'Next run'),
      value: <ValueWithDetail value={nextRun.label} detail={nextRunDetail} />
    },
    ...(showUsage
      ? [
          {
            key: 'spend',
            label: t('auto.components.automations.AutomationDetail.401f40ae79', 'Est. spend'),
            value: (
              <ValueWithDetail
                value={formatAutomationCost(usage.estimatedCostUsd, t)}
                detail={usageDetail}
              />
            )
          }
        ]
      : [])
  ]

  return (
    <AutomationPropertyCard
      title={t('auto.components.automations.AutomationDetail.statusTitle', 'Status')}
      properties={properties}
      plain={plain}
    />
  )
}
