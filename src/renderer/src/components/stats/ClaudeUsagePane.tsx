import { usageFailureMessage } from './usage-failure-message'
import { useUsageObservation } from '../../store/slices/usage/use-usage-observation'

import type {
  ClaudeUsageRange,
  ClaudeUsageScope
} from '../../../../shared/agent-usage/analytics/claude-usage-types'
import { useAppStore } from '../../store'
import { ClaudeUsageDetails } from './ClaudeUsageDetails'
import { ClaudeUsageLoadingState } from './ClaudeUsageLoadingState'
import { ShareUsageButton } from './ShareUsageButton'
import { StatCard, StatGrid } from './StatCard'
import { activityCountLabel } from './usage-count-labels'
import { UsageFilterMenu, UsageTrackingPaneShell } from './UsageTrackingPaneShell'
import { EMPTY_FIGURE, formatCost, formatPercent, formatTokens } from './usage-formatters'
import { unpricedCostLabel } from './unpriced-cost-label'
import { translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

const RANGE_OPTIONS: ClaudeUsageRange[] = ['7d', '30d', '90d', 'all']
const SCOPE_OPTIONS: { value: ClaudeUsageScope; label: string }[] = [
  {
    value: 'knotport',
    get label() {
      return translate(
        'auto.components.stats.ClaudeUsagePane.4f8368c272',
        'Knotport worktrees only'
      )
    }
  },
  {
    value: 'all',
    get label() {
      return translate('auto.components.stats.ClaudeUsagePane.5ce4842c2c', 'All local Claude usage')
    }
  }
]
const RANGE_LABELS: Record<ClaudeUsageRange, string> = {
  get '7d'() {
    return translate('auto.components.stats.ClaudeUsagePane.rangeLast7Days', 'Last 7 days')
  },
  get '30d'() {
    return translate('auto.components.stats.ClaudeUsagePane.rangeLast30Days', 'Last 30 days')
  },
  get '90d'() {
    return translate('auto.components.stats.ClaudeUsagePane.rangeLast90Days', 'Last 90 days')
  },
  get all() {
    return translate('auto.components.stats.ClaudeUsagePane.rangeAllTime', 'All time')
  }
}

export function ClaudeUsagePane(): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const scanState = useAppStore((state) => state.claudeUsageScanState)
  const failure = useAppStore((state) => state.claudeUsageFailure)
  const failureMessage = usageFailureMessage(failure, t)
  const summary = useAppStore((state) => state.claudeUsageSummary)
  const daily = useAppStore((state) => state.claudeUsageDaily)
  const modelBreakdown = useAppStore((state) => state.claudeUsageModelBreakdown)
  const projectBreakdown = useAppStore((state) => state.claudeUsageProjectBreakdown)
  const recentSessions = useAppStore((state) => state.claudeUsageRecentSessions)
  const scope = useAppStore((state) => state.claudeUsageScope)
  const range = useAppStore((state) => state.claudeUsageRange)
  const observeClaudeUsage = useAppStore((state) => state.observeClaudeUsage)
  const setClaudeUsageEnabled = useAppStore((state) => state.setClaudeUsageEnabled)
  const refreshClaudeUsage = useAppStore((state) => state.refreshClaudeUsage)
  const setClaudeUsageScope = useAppStore((state) => state.setClaudeUsageScope)
  const setClaudeUsageRange = useAppStore((state) => state.setClaudeUsageRange)
  const recordFeatureInteraction = useAppStore((state) => state.recordFeatureInteraction)

  useUsageObservation(observeClaudeUsage)

  const handleSetEnabled = (enabled: boolean): void => {
    recordFeatureInteraction('usage-tracking')
    void setClaudeUsageEnabled(enabled)
  }

  const title = t('auto.components.stats.ClaudeUsagePane.6afacbee37', 'Claude Usage Tracking')
  const enableLabel = t(
    'auto.components.stats.ClaudeUsagePane.424cd50412',
    'Enable Claude usage analytics'
  )

  if (!scanState?.enabled) {
    return (
      <UsageTrackingPaneShell
        enabled={false}
        failure={failureMessage}
        stateKnown={scanState !== null}
        retry={{ label: t('usage.failure.retry', 'Refresh'), onRefresh: refreshClaudeUsage }}
        title={title}
        disabledDescription={t(
          'auto.components.stats.ClaudeUsagePane.0cb1a36d7d',
          'Reads local Claude usage logs to show token, model, and session stats.'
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
    return <ClaudeUsageLoadingState title={title} />
  }

  const hasAnyData = summary?.hasAnyClaudeData ?? scanState.hasAnyClaudeData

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
      refreshAriaLabel={t(
        'auto.components.stats.ClaudeUsagePane.c5b9b344d0',
        'Refresh Claude usage'
      )}
      refreshLabel={t('auto.components.stats.ClaudeUsagePane.8d18bbb771', 'Refresh')}
      filters={[
        <UsageFilterMenu
          key="scope"
          label={t('auto.components.stats.ClaudeUsagePane.f61cffb9c8', 'Scope')}
          value={scope}
          options={SCOPE_OPTIONS}
          onValueChange={(value) => void setClaudeUsageScope(value)}
        />,
        <UsageFilterMenu
          key="range"
          label={t('auto.components.stats.ClaudeUsagePane.505be9aac4', 'Range')}
          value={range}
          options={RANGE_OPTIONS.map((value) => ({ value, label: RANGE_LABELS[value] }))}
          onValueChange={(value) => void setClaudeUsageRange(value)}
        />
      ]}
      emptyMessage={t(
        'auto.components.stats.ClaudeUsagePane.7dde9331fd',
        'No local Claude usage found yet for this scope.'
      )}
      onEnabledChange={handleSetEnabled}
      onRefresh={() => void refreshClaudeUsage()}
      headerAction={
        summary && daily.length > 0 ? (
          <ShareUsageButton provider="claude" summary={summary} daily={daily} range={range} />
        ) : undefined
      }
    >
      <>
        <div className="space-y-5">
          <StatGrid className="@xl:grid-cols-[1fr_1fr_1.35fr_1.25fr]">
            <StatCard
              size="lead"
              label={t('auto.components.stats.ClaudeUsagePane.ea71fae8fc', 'Input tokens')}
              value={formatTokens(summary?.inputTokens ?? 0, intlLocale)}
            />
            <StatCard
              size="lead"
              label={t('auto.components.stats.ClaudeUsagePane.2b8a2f14aa', 'Output tokens')}
              value={formatTokens(summary?.outputTokens ?? 0, intlLocale)}
            />
            <StatCard
              size="lead"
              label={t('stats.sessions', 'Sessions')}
              value={(summary?.sessions ?? 0).toLocaleString(intlLocale)}
              detail={activityCountLabel(summary?.turns ?? 0, 'turns', t, intlLocale)}
            />
            <StatCard
              size="lead"
              label={unpricedCostLabel(
                t('auto.components.stats.ClaudeUsagePane.b26d4ddb58', 'Est. API-equivalent cost'),
                summary,
                t
              )}
              value={formatCost(summary?.estimatedCostUsd ?? null)}
            />
          </StatGrid>
          <StatGrid className="@xl:grid-cols-4">
            <StatCard
              label={t('auto.components.stats.ClaudeUsagePane.268cf0af51', 'Cache read')}
              value={formatTokens(summary?.cacheReadTokens ?? 0, intlLocale)}
            />
            <StatCard
              label={t('auto.components.stats.ClaudeUsagePane.b786fb4a70', 'Cache write')}
              value={formatTokens(summary?.cacheWriteTokens ?? 0, intlLocale)}
            />
            <StatCard
              label={t('auto.components.stats.ClaudeUsagePane.1634c4f404', 'Cache reuse rate')}
              value={formatPercent(summary?.cacheReuseRate)}
            />
            <StatCard
              label={t('auto.components.stats.ClaudeUsagePane.8cc23be4a3', 'Zero-cache-read turns')}
              value={
                summary && summary.turns > 0
                  ? formatPercent(summary.zeroCacheReadTurns / summary.turns)
                  : EMPTY_FIGURE
              }
            />
          </StatGrid>
          <p className="text-settings-detail text-muted-foreground">
            {t(
              'auto.components.stats.ClaudeUsagePane.51ae85fa00',
              'Cache reuse rate is calculated as cache read tokens / (input tokens + cache read tokens).'
            )}
          </p>
        </div>

        <ClaudeUsageDetails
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
