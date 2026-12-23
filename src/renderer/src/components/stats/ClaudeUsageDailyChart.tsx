import type { ClaudeUsageDailyPoint } from '../../../../shared/agent-usage/analytics/claude-usage-types'
import { useTranslate } from '@/i18n/use-translate'
import { UsageDailyTokenChart } from './UsageDailyTokenChart'
import { USAGE_TOKEN_SERIES_CLASS } from './usage-token-series'

type ClaudeUsageDailyChartProps = {
  daily: ClaudeUsageDailyPoint[]
}

export function ClaudeUsageDailyChart({ daily }: ClaudeUsageDailyChartProps): React.JSX.Element {
  const t = useTranslate()

  return (
    <UsageDailyTokenChart
      title={t('auto.components.stats.ClaudeUsageDailyChart.c9f7cd30e9', 'Daily usage')}
      tokensLabel={t('auto.components.stats.ClaudeUsageDailyChart.a7902d3c1d', 'tokens')}
      daily={daily}
      firstSeriesAt="bottom"
      total={(entry) =>
        entry.inputTokens + entry.outputTokens + entry.cacheReadTokens + entry.cacheWriteTokens
      }
      series={[
        {
          key: 'input',
          label: t('auto.components.stats.ClaudeUsageDailyChart.d7fb787e6b', 'Input'),
          value: (entry) => entry.inputTokens,
          className: USAGE_TOKEN_SERIES_CLASS.input
        },
        {
          key: 'output',
          label: t('auto.components.stats.ClaudeUsageDailyChart.7d2efeff5e', 'Output'),
          value: (entry) => entry.outputTokens,
          className: USAGE_TOKEN_SERIES_CLASS.output
        },
        {
          key: 'cache-read',
          label: t('auto.components.stats.ClaudeUsageDailyChart.61c58f8976', 'Cache read'),
          value: (entry) => entry.cacheReadTokens,
          className: USAGE_TOKEN_SERIES_CLASS.cached
        },
        {
          key: 'cache-write',
          label: t('auto.components.stats.ClaudeUsageDailyChart.2a6360c7cb', 'Cache write'),
          value: (entry) => entry.cacheWriteTokens,
          className: USAGE_TOKEN_SERIES_CLASS.secondary
        }
      ]}
    />
  )
}
