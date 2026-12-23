import { StatsBlock } from './StatCard'
import { formatUsageTokens } from './usage-overview-model'
import type { UsageOverviewDailyPoint, UsageOverviewModel } from './usage-overview-types'
import { getIntlLocale } from '@/i18n/i18n'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

const INTENSITY_CLASS: Record<UsageOverviewDailyPoint['intensity'], string> = {
  0: 'bg-foreground/6',
  1: 'bg-foreground/20',
  2: 'bg-foreground/38',
  3: 'bg-foreground/60',
  4: 'bg-foreground/90'
}

function formatDayLabel(day: string, intlLocale: string = getIntlLocale()): string {
  const parsed = new Date(`${day}T12:00:00`)
  if (Number.isNaN(parsed.getTime())) {
    return day
  }
  return parsed.toLocaleDateString(intlLocale, {
    month: 'short',
    day: 'numeric'
  })
}

export function TokenMixBar({ overview }: { overview: UsageOverviewModel }): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const segments = [
    {
      key: 'new-input',
      label: t('auto.components.stats.usage.overview.sections.9365b14a4e', 'New input'),
      value: overview.newInputTokens,
      className: 'bg-foreground'
    },
    {
      key: 'output',
      label: t('auto.components.stats.usage.overview.sections.7f270458af', 'Output'),
      value: overview.outputTokens,
      // Reasoning is part of output, so it annotates that entry instead of adding a segment.
      note:
        overview.reasoningTokens > 0
          ? `${formatUsageTokens(overview.reasoningTokens, intlLocale)} ${t('auto.components.stats.usage.overview.sections.e65084cb4b', 'reasoning')}`
          : null,
      className: 'bg-foreground/55'
    },
    {
      key: 'cache',
      label: t('auto.components.stats.usage.overview.sections.0015facc1f', 'Cache'),
      value: overview.cacheTokens,
      className: 'bg-foreground/25'
    }
  ]
  // Codex cached input is already part of input; use normalized new/cache buckets to avoid double-counting.
  const mixTotal = segments.reduce((sum, segment) => sum + segment.value, 0)

  return (
    <section className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <h3 className="text-settings-body font-medium text-foreground">
        {t('auto.components.stats.usage.overview.sections.4ff104da47', 'Token mix')}
      </h3>
      <div
        role="img"
        className="flex h-1.5 min-w-32 flex-1 gap-0.5 overflow-hidden rounded-full"
        aria-label={segments
          .map((segment) =>
            t(
              'auto.components.stats.usage.overview.sections.32330a6e66',
              '{{value0}}: {{value1}} tokens',
              { value0: segment.label, value1: segment.value.toLocaleString(intlLocale) }
            )
          )
          .join(', ')}
      >
        {segments.map((segment) =>
          segment.value > 0 ? (
            <div
              key={segment.key}
              className={cn('h-full', segment.className)}
              style={{ width: `${(segment.value / mixTotal) * 100}%` }}
            />
          ) : null
        )}
      </div>
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-settings-detail text-muted-foreground">
        {segments.map((segment) => (
          <li key={segment.key} className="flex items-center gap-1.5 whitespace-nowrap">
            <span aria-hidden className={cn('size-2 rounded-[2px]', segment.className)} />
            {segment.label}
            <span className="font-medium tabular-nums text-foreground">
              {formatUsageTokens(segment.value, intlLocale)}
            </span>
            {segment.note ? <span className="tabular-nums">({segment.note})</span> : null}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function DailyIntensityGrid({
  days,
  bestDay
}: {
  days: UsageOverviewDailyPoint[]
  bestDay: UsageOverviewDailyPoint | null
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  return (
    <StatsBlock
      title={t('auto.components.stats.usage.overview.sections.69e2b50427', 'Daily intensity')}
      note={
        bestDay && bestDay.totalTokens > 0
          ? t('stats.bestDay', 'Best day {{day}} · {{tokens}}', {
              day: formatDayLabel(bestDay.day, intlLocale),
              tokens: formatUsageTokens(bestDay.totalTokens, intlLocale)
            })
          : null
      }
    >
      <ol
        className="grid grid-cols-[repeat(21,minmax(0,1fr))] gap-1 @xl:grid-cols-[repeat(42,minmax(0,1fr))]"
        aria-label={t(
          'auto.components.stats.usage.overview.sections.52d9221dc0',
          'Recent token activity heatmap'
        )}
      >
        {days.map((day) => {
          const label = t(
            'auto.components.stats.usage.overview.sections.32330a6e66',
            '{{value0}}: {{value1}} tokens',
            {
              value0: formatDayLabel(day.day, intlLocale),
              value1: day.totalTokens.toLocaleString(intlLocale)
            }
          )
          return (
            <li
              key={day.day}
              title={label}
              className={cn('aspect-square rounded-[3px]', INTENSITY_CLASS[day.intensity])}
            >
              <span className="sr-only">{label}</span>
            </li>
          )
        })}
      </ol>
      <div className="mt-1.5 flex justify-between text-settings-detail text-muted-foreground">
        <span>{formatDayLabel(days[0]?.day ?? '', intlLocale)}</span>
        <span>{formatDayLabel(days.at(-1)?.day ?? '', intlLocale)}</span>
      </div>
    </StatsBlock>
  )
}
