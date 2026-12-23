import { useState } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import { useIntlLocale } from '@/i18n/use-translate'
import { formatTokens } from './usage-formatters'
import { cn } from '@/lib/class-names'

type UsageDailyTokenSeries<T> = {
  key: string
  label: string
  className: string
  value: (entry: T) => number
  // Defaults to `value`; lets a segment drawn as a part still report its provider total.
  tooltipValue?: (entry: T) => number
}

type UsageDailyTokenChartProps<T extends { day: string }> = {
  title: string
  tokensLabel: string
  daily: T[]
  // Listed in legend order.
  series: UsageDailyTokenSeries<T>[]
  // Where the first series sits in each bar; keeps each provider's established stack order.
  firstSeriesAt: 'bottom' | 'top'
  // Provider-reported day total, shown while every series is visible.
  total: (entry: T) => number
}

export function UsageDailyTokenChart<T extends { day: string }>({
  title,
  tokensLabel,
  daily,
  series,
  firstSeriesAt,
  total
}: UsageDailyTokenChartProps<T>): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const [hiddenKeys, setHiddenKeys] = useState<ReadonlySet<string>>(() => new Set())
  const visibleSeries = series.filter((item) => !hiddenKeys.has(item.key))
  const getStackHeight = (entry: T): number =>
    visibleSeries.reduce((sum, item) => sum + item.value(entry), 0)
  const getDayTotal = (entry: T): number =>
    hiddenKeys.size === 0 ? total(entry) : getStackHeight(entry)

  const shownDays = daily.slice(-10)
  const maxDailyTotal = Math.max(1, ...shownDays.map(getStackHeight))

  const toggleSeries = (key: string): void => {
    setHiddenKeys((current) => {
      const next = new Set(current)
      if (!next.delete(key)) {
        next.add(key)
      }
      return next
    })
  }

  return (
    <section className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="text-settings-heading font-semibold text-foreground">{title}</h3>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {series.map((item) => {
            const isHidden = hiddenKeys.has(item.key)
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={!isHidden}
                // Keep at least one type shown so the chart never collapses to empty 0 bars.
                disabled={!isHidden && visibleSeries.length === 1}
                onClick={() => toggleSeries(item.key)}
                className={cn(
                  'flex items-center gap-1.5 rounded-sm text-settings-detail text-muted-foreground transition-colors enabled:hover:text-foreground',
                  isHidden && 'line-through opacity-60'
                )}
              >
                <span aria-hidden className={cn('size-2 rounded-[2px]', item.className)} />
                {item.label}
              </button>
            )
          })}
        </div>
      </div>
      <div className="grid h-44 grid-cols-10 items-end gap-3">
        {shownDays.map((entry) => (
          <div key={entry.day} className="flex h-full min-w-0 flex-col justify-end gap-2">
            <span className="text-center text-settings-caption whitespace-nowrap tabular-nums text-muted-foreground">
              {formatTokens(getDayTotal(entry), intlLocale)}
            </span>
            <div className="flex min-h-0 flex-1 items-end justify-center">
              <div className="flex h-full w-full max-w-9 overflow-hidden">
                <div
                  className={`flex h-full w-full ${firstSeriesAt === 'bottom' ? 'flex-col-reverse' : 'flex-col justify-end'}`}
                >
                  {visibleSeries.map((item) => {
                    const value = item.value(entry)
                    const tooltipValue = item.tooltipValue?.(entry) ?? value
                    return value > 0 ? (
                      <TooltipProvider key={item.key}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <div
                              className={item.className}
                              style={{ height: `${(value / maxDailyTotal) * 100}%` }}
                            />
                          </TooltipTrigger>
                          <TooltipContent side="top" sideOffset={8}>
                            <div className="text-xs">
                              <div>{entry.day}</div>
                              <div>
                                {item.label}: {tooltipValue.toLocaleString(intlLocale)}{' '}
                                {tokensLabel}
                              </div>
                            </div>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    ) : null
                  })}
                </div>
              </div>
            </div>
            <span className="text-center text-settings-caption whitespace-nowrap tabular-nums text-muted-foreground">
              {entry.day.slice(5)}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}
