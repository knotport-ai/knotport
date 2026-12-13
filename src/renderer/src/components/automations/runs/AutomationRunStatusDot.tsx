import React from 'react'
import { cn } from '@/lib/class-names'
import type { AutomationRunStatus } from '../../../../../shared/automations/history/automation-run'
import { useTranslate } from '@/i18n/use-translate'
import {
  getToneForAutomationRunStatus,
  type AutomationLastRunTone
} from '../../../../../shared/automation-last-run'
import { getAutomationRunStatusLabel } from '../automation-page-parts'
import { StatusBadge, type StatusBadgeTone } from '@/components/ui/status-badge'

const STATUS_BADGE_TONE: Record<AutomationLastRunTone, StatusBadgeTone> = {
  failed: 'error',
  succeeded: 'success',
  running: 'neutral',
  skipped: 'neutral',
  never: 'neutral',
  unknown: 'neutral'
}

/** A run's outcome at a glance in StatusBadge's 6px dot; the status word next to it carries the meaning. */
export function AutomationRunStatusDot({
  status,
  className
}: {
  status: AutomationRunStatus
  className?: string
}): React.JSX.Element {
  const tone = getToneForAutomationRunStatus(status)
  return (
    <span
      aria-hidden="true"
      className={cn(
        'size-1.5 shrink-0 rounded-full',
        tone === 'failed' && 'bg-status-dot-error',
        tone === 'succeeded' && 'bg-status-dot-success',
        tone === 'running' && 'bg-status-dot-neutral motion-safe:animate-pulse',
        (tone === 'skipped' || tone === 'unknown' || tone === 'never') &&
          'border border-status-dot-neutral',
        className
      )}
    />
  )
}

/** Dot + status word, the one way run status is drawn; a failure reads in red. */
export function AutomationRunStatusLabel({
  status,
  badge = false,
  className
}: {
  status: AutomationRunStatus
  /** The shared StatusBadge, for the run page header. */
  badge?: boolean
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const tone = getToneForAutomationRunStatus(status)
  const label = getAutomationRunStatusLabel(status, t)
  if (badge) {
    return (
      <StatusBadge
        tone={STATUS_BADGE_TONE[tone]}
        busy={tone === 'running'}
        title={label}
        className={className}
      >
        {label}
      </StatusBadge>
    )
  }
  return (
    <span
      title={label}
      className={cn(
        'inline-flex min-w-0 shrink-0 items-center gap-1.5 whitespace-nowrap',
        tone === 'failed' ? 'text-destructive' : 'text-muted-foreground',
        className
      )}
    >
      <AutomationRunStatusDot status={status} />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  )
}
