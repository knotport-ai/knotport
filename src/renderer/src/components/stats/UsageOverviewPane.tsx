import { usageFailureMessage } from './usage-failure-message'
import { useUsageObservation } from '../../store/slices/usage/use-usage-observation'
import { useMemo, type ReactNode } from 'react'
import { useAppStore } from '../../store'
import { SkeletonText } from '../ui/skeleton'
import { StatusBadge } from '../ui/status-badge'
import { StatCard, StatGrid, StatsBlock } from './StatCard'
import { StatsHeaderLine, StatsUpdatedRefresh } from './StatsHeaderLine'
import { sessionCountLabel } from './usage-count-labels'
import { EMPTY_FIGURE, formatPercent } from './usage-formatters'
import { getRecentUsageDays } from './usage-overview-daily-series'
import { buildUsageOverview, formatUsageCost, formatUsageTokens } from './usage-overview-model'
import { DailyIntensityGrid, TokenMixBar } from './usage-overview-sections'
import { ProviderUsageTable } from './ProviderUsageTable'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useRememberedRowCount } from '../settings/section-layout/use-remembered-row-count'

const RECENT_DAY_COUNT = 42

const NOTHING_ENABLED = 0
const NO_DATA_YET = 1
const HAS_DATA = 2

export function UsageOverviewPane({
  description,
  activity,
  checkingHost = false
}: {
  description: string
  /** The host has not said yet whether it can answer, so nothing is read and nothing can be changed. */
  checkingHost?: boolean
  /** Figures that do not come from a provider's token logs, shown above them. */
  activity: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const claudeFailure = useAppStore((state) => state.claudeUsageFailure)
  const claudeScanState = useAppStore((state) => state.claudeUsageScanState)
  const claudeSummary = useAppStore((state) => state.claudeUsageSummary)
  const claudeDaily = useAppStore((state) => state.claudeUsageDaily)
  const codexFailure = useAppStore((state) => state.codexUsageFailure)
  const codexScanState = useAppStore((state) => state.codexUsageScanState)
  const codexSummary = useAppStore((state) => state.codexUsageSummary)
  const codexDaily = useAppStore((state) => state.codexUsageDaily)
  const openCodeFailure = useAppStore((state) => state.openCodeUsageFailure)
  const openCodeScanState = useAppStore((state) => state.openCodeUsageScanState)
  const openCodeSummary = useAppStore((state) => state.openCodeUsageSummary)
  const openCodeDaily = useAppStore((state) => state.openCodeUsageDaily)
  const museFailure = useAppStore((state) => state.museUsageFailure)
  const museScanState = useAppStore((state) => state.museUsageScanState)
  const museSummary = useAppStore((state) => state.museUsageSummary)
  const museDaily = useAppStore((state) => state.museUsageDaily)
  const observeClaudeUsage = useAppStore((state) => state.observeClaudeUsage)
  const observeCodexUsage = useAppStore((state) => state.observeCodexUsage)
  const observeOpenCodeUsage = useAppStore((state) => state.observeOpenCodeUsage)
  const observeMuseUsage = useAppStore((state) => state.observeMuseUsage)
  const refreshClaudeUsage = useAppStore((state) => state.refreshClaudeUsage)
  const refreshCodexUsage = useAppStore((state) => state.refreshCodexUsage)
  const refreshOpenCodeUsage = useAppStore((state) => state.refreshOpenCodeUsage)
  const refreshMuseUsage = useAppStore((state) => state.refreshMuseUsage)
  const setClaudeUsageEnabled = useAppStore((state) => state.setClaudeUsageEnabled)
  const setCodexUsageEnabled = useAppStore((state) => state.setCodexUsageEnabled)
  const setOpenCodeUsageEnabled = useAppStore((state) => state.setOpenCodeUsageEnabled)
  const setMuseUsageEnabled = useAppStore((state) => state.setMuseUsageEnabled)
  const recordFeatureInteraction = useAppStore((state) => state.recordFeatureInteraction)

  useUsageObservation(observeClaudeUsage, !checkingHost)
  useUsageObservation(observeCodexUsage, !checkingHost)
  useUsageObservation(observeOpenCodeUsage, !checkingHost)
  useUsageObservation(observeMuseUsage, !checkingHost)

  const overview = useMemo(
    () =>
      buildUsageOverview({
        claude: {
          scanState: claudeScanState,
          summary: claudeSummary,
          daily: claudeDaily
        },
        codex: {
          scanState: codexScanState,
          summary: codexSummary,
          daily: codexDaily
        },
        opencode: {
          scanState: openCodeScanState,
          summary: openCodeSummary,
          daily: openCodeDaily
        },
        muse: {
          scanState: museScanState,
          summary: museSummary,
          daily: museDaily
        }
      }),
    [
      claudeDaily,
      claudeScanState,
      claudeSummary,
      codexDaily,
      codexScanState,
      codexSummary,
      museDaily,
      museScanState,
      museSummary,
      openCodeDaily,
      openCodeScanState,
      openCodeSummary
    ]
  )
  const recentDays = useMemo(
    () => getRecentUsageDays(overview.daily, RECENT_DAY_COUNT),
    [overview.daily]
  )
  const scanning = overview.providers.filter((provider) => provider.isScanning)
  const setProviderEnabled = {
    claude: setClaudeUsageEnabled,
    codex: setCodexUsageEnabled,
    opencode: setOpenCodeUsageEnabled,
    muse: setMuseUsageEnabled
  }

  const failures = [
    { name: 'Claude', message: usageFailureMessage(claudeFailure, t) },
    { name: 'Codex', message: usageFailureMessage(codexFailure, t) },
    { name: 'OpenCode', message: usageFailureMessage(openCodeFailure, t) },
    { name: 'Muse', message: usageFailureMessage(museFailure, t) }
  ]
  const failureGroups = new Map<string, string[]>()
  for (const { name, message } of failures) {
    if (message) {
      failureGroups.set(message, [...(failureGroups.get(message) ?? []), name])
    }
  }
  const knownProviders = {
    claude: claudeScanState,
    codex: codexScanState,
    opencode: openCodeScanState,
    muse: museScanState
  }
  const allProvidersKnown = Object.values(knownProviders).every(Boolean)
  const canRefresh =
    !checkingHost &&
    (overview.hasAnyEnabledProvider ||
      failureGroups.size > 0 ||
      Object.values(knownProviders).some((state) => !state))
  // Until every provider has answered, the page keeps the shape it had last time.
  const shape = !overview.hasAnyEnabledProvider
    ? NOTHING_ENABLED
    : overview.hasAnyData
      ? HAS_DATA
      : NO_DATA_YET
  const lastShape = useRememberedRowCount('stats:overview-shape', allProvidersKnown, shape)
  const settled = allProvidersKnown || overview.hasAnyData
  const shownShape = settled ? shape : lastShape
  const settledText = (text: string): React.ReactNode =>
    settled ? text : <SkeletonText>{text}</SkeletonText>

  const handleRefresh = (): void => {
    void Promise.all([
      claudeScanState?.enabled || claudeFailure || !claudeScanState
        ? refreshClaudeUsage()
        : Promise.resolve(),
      codexScanState?.enabled || codexFailure || !codexScanState
        ? refreshCodexUsage()
        : Promise.resolve(),
      openCodeScanState?.enabled || openCodeFailure || !openCodeScanState
        ? refreshOpenCodeUsage()
        : Promise.resolve(),
      museScanState?.enabled || museFailure || !museScanState
        ? refreshMuseUsage()
        : Promise.resolve()
    ])
  }

  const scanNotice =
    scanning.length > 0
      ? t(
          'stats.scanningNotice',
          'Scanning {{providers}} logs. Totals update as each scan finishes.',
          {
            providers: new Intl.ListFormat(intlLocale, { type: 'conjunction' }).format(
              scanning.map((provider) => provider.label)
            )
          }
        )
      : null

  // A figure without data reads as a dash, never as a real zero.
  const figure = (value: string): string => (overview.hasAnyData ? value : EMPTY_FIGURE)

  return (
    <div className="@container space-y-8" data-testid="usage-overview-pane">
      <div className="space-y-1.5">
        <StatsHeaderLine
          actions={
            <StatsUpdatedRefresh
              updatedAt={overview.lastUpdatedAt}
              refreshing={scanning.length > 0}
              disabled={!canRefresh}
              refreshLabel={t('auto.components.stats.UsageOverviewPane.ca6bc5fded', 'Refresh')}
              refreshAriaLabel={t(
                'auto.components.stats.UsageOverviewPane.e06d1baf5c',
                'Refresh usage overview'
              )}
              onRefresh={handleRefresh}
            />
          }
        >
          <p>{description}</p>
        </StatsHeaderLine>
        {[...failureGroups].map(([message, names]) => (
          <p key={message} role="alert" className="text-settings-detail text-destructive">
            {names.join(', ')}: {message}
          </p>
        ))}
      </div>

      {activity}

      <StatsBlock
        title={t('stats.tokens', 'Tokens')}
        note={
          overview.hasPartialCost
            ? t('stats.partialCost', 'Some model prices are unavailable')
            : t('stats.allProviders', 'All providers')
        }
      >
        {shownShape === NOTHING_ENABLED ? (
          <p className="text-settings-body text-muted-foreground">
            {settledText(
              t(
                'auto.components.stats.UsageOverviewPane.6c00c46815',
                'Enable a provider to scan local agent logs and build the combined token ledger.'
              )
            )}
          </p>
        ) : (
          <div className="relative">
            <StatGrid className="@xl:grid-cols-4">
              <StatCard
                label={t('auto.components.stats.UsageOverviewPane.3887b94ce5', 'Total tokens')}
                value={figure(formatUsageTokens(overview.totalTokens, intlLocale))}
              />
              <StatCard
                label={t('auto.components.stats.UsageOverviewPane.0eaf937335', 'Est. cost')}
                value={figure(formatUsageCost(overview.estimatedCostUsd))}
              />
              <StatCard
                label={t('auto.components.stats.UsageOverviewPane.327603fe8b', 'Active days')}
                value={figure(overview.activeDays.toLocaleString(intlLocale))}
              />
              <StatCard
                label={t('auto.components.stats.UsageOverviewPane.70f36452d4', 'Cache share')}
                value={figure(formatPercent(overview.cacheShare))}
              />
            </StatGrid>
            {shownShape === NO_DATA_YET ? (
              <p
                className={cn(
                  'mt-3 text-settings-body text-muted-foreground',
                  // A running scan may still find some.
                  scanNotice && 'invisible'
                )}
              >
                {settledText(
                  t(
                    'auto.components.stats.UsageOverviewPane.noLocalUsageYet',
                    'No local Claude, Codex, OpenCode, or Muse usage found yet. The overview will populate after the next agent session writes token logs.'
                  )
                )}
              </p>
            ) : null}
            {scanNotice ? (
              // Scans come and go, so the notice sits in the gap under this block and moves nothing.
              <div className="absolute inset-x-0 top-full mt-1 flex">
                <StatusBadge
                  tone="progress"
                  className="max-w-full"
                  role="status"
                  title={scanNotice}
                >
                  <span className="truncate">{scanNotice}</span>
                </StatusBadge>
              </div>
            ) : null}
          </div>
        )}
      </StatsBlock>

      {shownShape === HAS_DATA ? (
        <div
          aria-hidden={settled ? undefined : true}
          className={cn('space-y-4', !settled && 'animate-pulse motion-reduce:animate-none')}
        >
          <DailyIntensityGrid days={recentDays} bestDay={overview.bestDay} />
          <TokenMixBar overview={overview} />
        </div>
      ) : null}

      <StatsBlock
        title={t('auto.components.stats.UsageOverviewPane.33f7b043d2', 'Providers')}
        note={
          allProvidersKnown
            ? t(
                'stats.providersSummary',
                '{{enabled}} enabled · {{withData}} with data · {{sessions}}',
                {
                  enabled: overview.enabledProviderCount,
                  withData: overview.dataProviderCount,
                  sessions: sessionCountLabel(overview.sessions, t, intlLocale)
                }
              )
            : EMPTY_FIGURE
        }
      >
        <ProviderUsageTable
          providers={overview.providers}
          totalTokens={overview.totalTokens}
          isKnown={(id) => !!knownProviders[id]}
          onEnabledChange={(id, enabled) => {
            recordFeatureInteraction('usage-tracking')
            void setProviderEnabled[id](enabled)
          }}
        />
      </StatsBlock>
    </div>
  )
}
