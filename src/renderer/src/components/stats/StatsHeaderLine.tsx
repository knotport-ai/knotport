import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { formatUpdatedAt, formatUpdatedAtShort } from './usage-formatters'

/** The line under the page title: what is shown on the left, its freshness and controls on the right. */
export function StatsHeaderLine({
  children,
  actions
}: {
  children?: ReactNode
  actions?: ReactNode
}): React.JSX.Element {
  return (
    <div
      data-stats-header-line=""
      className="flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-1"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-settings-subtitle text-muted-foreground">
        {children}
      </div>
      {actions ? (
        <div className="ml-auto flex shrink-0 items-center gap-1.5 text-settings-detail text-muted-foreground">
          {actions}
        </div>
      ) : null}
    </div>
  )
}

/** "Updated 1:32 AM" with its refresh; the full date and time are in the tooltip. */
export function StatsUpdatedRefresh({
  updatedAt,
  refreshing,
  disabled = false,
  refreshLabel,
  refreshAriaLabel,
  leadingAction,
  onRefresh
}: {
  updatedAt: number | null
  refreshing: boolean
  disabled?: boolean
  refreshLabel: ReactNode
  refreshAriaLabel: string
  /** Sits between the time and the refresh, e.g. Share. */
  leadingAction?: ReactNode
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  return (
    <>
      <span
        className="whitespace-nowrap tabular-nums"
        title={updatedAt ? formatUpdatedAt(updatedAt, t, intlLocale) : undefined}
      >
        {formatUpdatedAtShort(updatedAt, t, intlLocale)}
      </span>
      {leadingAction}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onRefresh}
            disabled={disabled || refreshing}
            aria-label={refreshAriaLabel}
          >
            <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {refreshLabel}
        </TooltipContent>
      </Tooltip>
    </>
  )
}
