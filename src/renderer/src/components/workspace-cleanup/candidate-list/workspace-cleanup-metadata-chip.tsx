import { statusBadgeVariants, type StatusBadgeTone } from '@/components/ui/status-badge'
import React from 'react'
import type { LucideIcon } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import type { StatusPillTone } from './workspace-cleanup-candidate-row-data'

const STATUS_TONES: Record<StatusPillTone, StatusBadgeTone> = {
  ready: 'success',
  review: 'warning',
  destructive: 'error',
  neutral: 'neutral'
}

export function WorkspaceCleanupMetadataChip({
  icon: Icon,
  label,
  value,
  tone = 'neutral',
  statusTone,
  wrap = false
}: {
  icon: LucideIcon
  label: string
  value?: string
  tone?: StatusPillTone
  /** Overrides `tone` for chips whose color comes from a domain state (e.g. review state). */
  statusTone?: StatusBadgeTone
  /** Wrap instead of overflowing, for labels whose meaning must stay readable in narrow rows. */
  wrap?: boolean
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            statusBadgeVariants({ variant: 'wash', tone: statusTone ?? STATUS_TONES[tone] }),
            // Why one box when wrapping: a long label stays a single tag, its icon beside the first line,
            // and padding sits inside max-w-full so nothing reaches past the cell.
            wrap ? 'max-w-full shrink items-start whitespace-normal rounded-[10px]' : 'h-5'
          )}
          aria-label={label}
        >
          <Icon className={cn('size-3', wrap && 'mt-0.5 shrink-0')} aria-hidden="true" />
          {value ? (
            <span className={wrap ? 'min-w-0 [overflow-wrap:anywhere]' : undefined}>{value}</span>
          ) : null}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/** Neutral facts read as plain text so chips stay reserved for status. */
export function WorkspaceCleanupMetadataText({
  icon: Icon,
  label,
  value,
  wrap = false,
  className
}: {
  icon: LucideIcon
  label: string
  value?: string
  /** Wrap instead of truncating, for text whose meaning must stay readable in narrow rows. */
  wrap?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            'inline-flex shrink-0 gap-1 text-xs text-muted-foreground',
            wrap ? 'min-h-5 min-w-0 max-w-full items-start py-0.5' : 'h-5 items-center',
            className
          )}
          aria-label={label}
        >
          <Icon className={cn('size-3 shrink-0', wrap && 'mt-0.5')} aria-hidden="true" />
          {value ? (
            <span className={wrap ? 'min-w-0 [overflow-wrap:anywhere]' : 'truncate'}>{value}</span>
          ) : null}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
