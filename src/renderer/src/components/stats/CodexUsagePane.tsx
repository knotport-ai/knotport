import { usageFailureMessage } from './usage-failure-message'
import { useUsageObservation } from '../../store/slices/usage/use-usage-observation'

import type {
  CodexUsageRange,
  CodexUsageScope
} from '../../../../shared/agent-usage/analytics/codex-usage-types'
import { useAppStore } from '../../store'
import { ClaudeUsageLoadingState } from './ClaudeUsageLoadingState'
import { CodexUsageDetails } from './CodexUsageDetails'
import { ShareUsageButton } from './ShareUsageButton'
import { StatCard, StatGrid } from './StatCard'
import { activityCountLabel } from './usage-count-labels'
import { UsageFilterMenu, UsageTrackingPaneShell } from './UsageTrackingPaneShell'
import { formatCost, formatTokens } from './usage-formatters'
import { unpricedCostLabel } from './unpriced-cost-label'
import { translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

const RANGE_OPTIONS: CodexUsageRange[] = ['7d', '30d', '90d', 'all']
const SCOPE_OPTIONS: { value: CodexUsageScope; label: string }[] = [
  {
    value: 'knotport',
    get label() {
      return translate('auto.components.stats.CodexUsagePane.201766b754', 'Knotport worktrees only')
    }
  },
  {
    value: 'all',
    get label() {
      return translate('auto.components.stats.CodexUsagePane.4fe8820098', 'All local Codex usage')
    }
  }
]
const RANGE_LABELS: Record<CodexUsageRange, string> = {
  get '7d'() {
    return translate('auto.components.stats.CodexUsagePane.rangeLast7Days', 'Last 7 days')
  },
  get '30d'() {
    return translate('auto.components.stats.CodexUsagePane.rangeLast30Days', 'Last 30 days')
  },
  get '90d'() {
    return translate('auto.components.stats.CodexUsagePane.rangeLast90Days', 'Last 90 days')
  },
  get all() {
    return translate('auto.components.stats.CodexUsagePane.rangeAllTime', 'All time')
  }
}

export function CodexUsagePane(): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const scanState = useAppStore((state) => state.codexUsageScanState)
  const failure = useAppStore((state) => state.codexUsageFailure)
  const failureMessage = usageFailureMessage(failure, t)
  const summary = useAppStore((state) => state.codexUsageSummary)
  const daily = useAppStore((state) => state.codexUsageDaily)
  const modelBreakdown = useAppStore((state) => state.codexUsageModelBreakdown)
  const projectBreakdown = useAppStore((state) => state.codexUsageProjectBreakdown)
  const recentSessions = useAppStore((state) => state.codexUsageRecentSessions)
  const scope = useAppStore((state) => state.codexUsageScope)
  const range = useAppStore((state) => state.codexUsageRange)
  const observeCodexUsage = useAppStore((state) => state.observeCodexUsage)
  const setCodexUsageEnabled = useAppStore((state) => state.setCodexUsageEnabled)
  const refreshCodexUsage = useAppStore((state) => state.refreshCodexUsage)
  const setCodexUsageScope = useAppStore((state) => state.setCodexUsageScope)
  const setCodexUsageRange = useAppStore((state) => state.setCodexUsageRange)
  const recordFeatureInteraction = useAppStore((state) => state.recordFeatureInteraction)

  useUsageObservation(observeCodexUsage)

  const handleSetEnabled = (enabled: boolean): void => {
    recordFeatureInteraction('usage-tracking')
    void setCodexUsageEnabled(enabled)
  }

  const title = t('auto.components.stats.CodexUsagePane.408210470c', 'Codex Usage Tracking')
  const enableLabel = t(
    'auto.components.stats.CodexUsagePane.f7c1affbd5',
    'Enable Codex usage analytics'
  )

  if (!scanState?.enabled) {
    return (
      <UsageTrackingPaneShell
        enabled={false}
        failure={failureMessage}
        stateKnown={scanState !== null}
        retry={{ label: t('usage.failure.retry', 'Refresh'), onRefresh: refreshCodexUsage }}
        title={title}
        disabledDescription={t(
          'auto.components.stats.CodexUsagePane.13badcd8f2',
          'Reads local Codex usage logs to show token, model, and session stats.'
        )}
        enableLabel={enableLabel}
        onEnabledChange={handleSetEnabled}
      />
    )
  }

  if (
    !failureMessage &&
    !summary &&
    (scanState.isScanning || scanState.lastScanCompletedAt === null)
  ) {
    return <ClaudeUsageLoadingState title={title} figureCount={6} />
  }

  const hasAnyData = summary?.hasAnyCodexData ?? scanState.hasAnyCodexData
  const costCardLabel = unpricedCostLabel(
    t('auto.components.stats.CodexUsagePane.1a18fbd56b', 'Est. API-equivalent cost'),
    summary,
    t
  )

  return (
    <UsageTrackingPaneShell
      enabled
      failure={failureMessage}
      title={title}
      updatedAt={scanState.lastScanCompletedAt}
      scanError={scanState.lastScanError}
      isRefreshing={scanState.isScanning}
      hasData={hasAnyData}
      enableLabel={enableLabel}
      refreshAriaLabel={t('auto.components.stats.CodexUsagePane.ec4d270e2c', 'Refresh Codex usage')}
      refreshLabel={t('auto.components.stats.CodexUsagePane.3022cda443', 'Refresh')}
      filters={[
        <UsageFilterMenu
          key="scope"
          label={t('auto.components.stats.CodexUsagePane.6d68e8399a', 'Scope')}
          value={scope}
          options={SCOPE_OPTIONS}
          onValueChange={(value) => void setCodexUsageScope(value)}
        />,
        <UsageFilterMenu
          key="range"
          label={t('auto.components.stats.CodexUsagePane.89162e019b', 'Range')}
          value={range}
          options={RANGE_OPTIONS.map((value) => ({ value, label: RANGE_LABELS[value] }))}
          onValueChange={(value) => void setCodexUsageRange(value)}
        />
      ]}
      emptyMessage={t(
        'auto.components.stats.CodexUsagePane.4c865393b4',
        'No local Codex usage found yet for this scope.'
      )}
      onEnabledChange={handleSetEnabled}
      onRefresh={() => void refreshCodexUsage()}
      headerAction={
        summary && daily.length > 0 ? (
          <ShareUsageButton provider="codex" summary={summary} daily={daily} range={range} />
        ) : undefined
      }
    >
      <>
        <div className="space-y-5">
          <StatGrid className="@xl:grid-cols-[1fr_1fr_1.35fr_1.25fr]">
            <StatCard
              size="lead"
              label={t('auto.components.stats.CodexUsagePane.e365eaa6fd', 'Input tokens')}
              value={formatTokens(summary?.inputTokens ?? 0, intlLocale)}
            />
            <StatCard
              size="lead"
              label={t('auto.components.stats.CodexUsagePane.5d8eba87bd', 'Output tokens')}
              value={formatTokens(summary?.outputTokens ?? 0, intlLocale)}
            />
            <StatCard
              size="lead"
              label={t('stats.sessions', 'Sessions')}
              value={(summary?.sessions ?? 0).toLocaleString(intlLocale)}
              detail={activityCountLabel(summary?.events ?? 0, 'events', t, intlLocale)}
            />
            <StatCard
              size="lead"
              label={costCardLabel}
              value={formatCost(summary?.estimatedCostUsd ?? null)}
            />
          </StatGrid>
          <StatGrid className="@xl:grid-cols-4">
            <StatCard
              label={t('auto.components.stats.CodexUsagePane.a9ac0f423a', 'Cached input')}
              value={formatTokens(summary?.cachedInputTokens ?? 0, intlLocale)}
            />
            <StatCard
              label={t('auto.components.stats.CodexUsagePane.6e18146e9b', 'Reasoning output')}
              value={formatTokens(summary?.reasoningOutputTokens ?? 0, intlLocale)}
            />
          </StatGrid>
          <p className="text-settings-detail text-muted-foreground">
            {t(
              'auto.components.stats.CodexUsagePane.94ac1f1ee7',
              'Reasoning tokens are shown for visibility, but cost is calculated from uncached input, cached input, and output only.'
            )}
          </p>
        </div>

        <CodexUsageDetails
          daily={daily}
          modelBreakdown={modelBreakdown}
          projectBreakdown={projectBreakdown}
          recentSessions={recentSessions}
          summary={summary}
        />
      </>
    </UsageTrackingPaneShell>
  )
}
