import type { CodexUsageDailyPoint } from '../../../../shared/agent-usage/analytics/codex-usage-types'
import { useTranslate } from '@/i18n/use-translate'
import { UsageDailyTokenChart } from './UsageDailyTokenChart'
import { USAGE_TOKEN_SERIES_CLASS } from './usage-token-series'

type CodexUsageDailyChartProps = {
  daily: CodexUsageDailyPoint[]
  // Codex and Muse count reasoning inside output; OpenCode reports it separately.
  reasoningIncludedInOutput?: boolean
}

export function CodexUsageDailyChart({
  daily,
  reasoningIncludedInOutput = false
}: CodexUsageDailyChartProps): React.JSX.Element {
  const t = useTranslate()

  return (
    <UsageDailyTokenChart
      title={t('auto.components.stats.CodexUsageDailyChart.609aa96e8b', 'Daily usage')}
      tokensLabel={t('auto.components.stats.CodexUsageDailyChart.e4bdcf0071', 'tokens')}
      daily={daily}
      firstSeriesAt="top"
      total={(entry) => entry.totalTokens}
      series={[
        {
          key: 'input',
          label: t('auto.components.stats.CodexUsageDailyChart.99a91d3143', 'Input'),
          value: (entry) => Math.max(0, entry.inputTokens - entry.cachedInputTokens),
          className: USAGE_TOKEN_SERIES_CLASS.input
        },
        {
          key: 'output',
          label: t('auto.components.stats.CodexUsageDailyChart.7b596a88b2', 'Output'),
          value: (entry) =>
            reasoningIncludedInOutput
              ? Math.max(0, entry.outputTokens - entry.reasoningOutputTokens)
              : entry.outputTokens,
          tooltipValue: (entry) => entry.outputTokens,
          className: USAGE_TOKEN_SERIES_CLASS.output
        },
        {
          key: 'cached-input',
          label: t('auto.components.stats.CodexUsageDailyChart.c646e1783c', 'Cached input'),
          value: (entry) => entry.cachedInputTokens,
          className: USAGE_TOKEN_SERIES_CLASS.cached
        },
        {
          key: 'reasoning',
          label: t('auto.components.stats.CodexUsageDailyChart.1e6f62d7e3', 'Reasoning'),
          value: (entry) => entry.reasoningOutputTokens,
          className: USAGE_TOKEN_SERIES_CLASS.secondary
        }
      ]}
    />
  )
}
