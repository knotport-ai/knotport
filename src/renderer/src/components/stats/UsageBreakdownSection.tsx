import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { StatsBlock } from './StatCard'
import { activityCountLabel, sessionCountLabel } from './usage-count-labels'
import { EMPTY_FIGURE, formatCost, formatTokens } from './usage-formatters'

export type UsageBreakdownRow = {
  key: string
  label: string
  tokens: number
  sessions: number
  eventsOrTurns: number
  hasInferredPricing?: boolean
  estimatedCostUsd?: number | null
}

type UsageBreakdownSectionProps = {
  title: string
  topLabel: string
  topValue: string | null | undefined
  rows: UsageBreakdownRow[]
  eventsOrTurns: 'events' | 'turns'
}

function usageRowDetail(
  row: UsageBreakdownRow,
  unit: 'events' | 'turns',
  t: Translate,
  intlLocale: string
): string {
  const parts = [
    sessionCountLabel(row.sessions, t, intlLocale),
    activityCountLabel(row.eventsOrTurns, unit, t, intlLocale)
  ]
  if (row.hasInferredPricing) {
    parts.push(t('stats.inferredPricing', 'inferred pricing'))
  }
  if (row.estimatedCostUsd !== null && row.estimatedCostUsd !== undefined) {
    parts.push(formatCost(row.estimatedCostUsd))
  }
  return parts.join(' · ')
}

export function UsageBreakdownSection({
  title,
  topLabel,
  topValue,
  rows,
  eventsOrTurns
}: UsageBreakdownSectionProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  return (
    <StatsBlock
      title={title}
      note={
        <>
          {topLabel} {topValue ?? EMPTY_FIGURE}
        </>
      }
    >
      <ul>
        {rows.slice(0, 5).map((row) => (
          <li
            key={row.key}
            className="flex items-center justify-between gap-4 border-t border-settings-divider py-2"
          >
            <div className="min-w-0">
              <p className="text-settings-body break-words text-foreground">{row.label}</p>
              <p className="text-settings-detail tabular-nums text-muted-foreground">
                {usageRowDetail(row, eventsOrTurns, t, intlLocale)}
              </p>
            </div>
            <span className="shrink-0 text-settings-body font-medium tabular-nums text-foreground">
              {formatTokens(row.tokens, intlLocale)}
            </span>
          </li>
        ))}
      </ul>
    </StatsBlock>
  )
}
