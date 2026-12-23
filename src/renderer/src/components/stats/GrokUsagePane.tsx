import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '../../store/index'
import { SettingsTextAction } from '../settings/form-controls/SettingsTextAction'
import { StatCard, StatGrid } from './StatCard'
import { StatsHeaderLine, StatsUpdatedRefresh } from './StatsHeaderLine'
import { EMPTY_FIGURE } from './usage-formatters'
import { formatRateLimitUserFacingError } from '../../../../shared/agent-usage/status-copy/rate-limit-user-facing-error'

export function GrokUsagePane(): React.JSX.Element {
  const t = useTranslate()
  const grok = useAppStore((s) => s.rateLimits.grok)
  const grokAuthConfigured = useAppStore((s) => s.rateLimits.grokAuthConfigured)
  const refreshGrokRateLimits = useAppStore((s) => s.refreshGrokRateLimits)
  const openSettingsPage = useAppStore((s) => s.openSettingsPage)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)
  // Settled snapshots hide background refetch status; track manual-refresh feedback locally like StatusBar.
  const [isRefreshing, setIsRefreshing] = useState(false)

  const handleRefresh = (): void => {
    if (isRefreshing) {
      return
    }
    setIsRefreshing(true)
    void refreshGrokRateLimits().finally(() => setIsRefreshing(false))
  }

  const openGrokAccounts = (): void => {
    openSettingsTarget({ pane: 'accounts', repoId: null, sectionId: 'accounts-grok' })
    openSettingsPage()
  }

  const paneTitle = t('auto.components.stats.GrokUsagePane.g8h9i0j1k2', 'Grok usage')
  const sourceDescription = (
    <p>
      {t(
        'auto.components.stats.GrokUsagePane.b2d3e4f5c6',
        'Weekly subscription credits from Grok CLI OAuth (~/.grok/auth.json). Same source as the status bar.'
      )}
    </p>
  )

  if (!grokAuthConfigured) {
    return (
      <section aria-label={paneTitle} className="space-y-3" data-testid="grok-usage-pane">
        <StatsHeaderLine>{sourceDescription}</StatsHeaderLine>
        <SettingsTextAction
          onClick={() => {
            recordFeatureInteraction('usage-tracking')
            openGrokAccounts()
          }}
        >
          {t('auto.components.stats.GrokUsagePane.c3e4f5a6b7', 'Set up in Accounts')}
        </SettingsTextAction>
      </section>
    )
  }

  const weeklyPercent =
    grok?.weekly && typeof grok.weekly.usedPercent === 'number'
      ? Math.round(grok.weekly.usedPercent)
      : null

  return (
    <section aria-label={paneTitle} className="@container space-y-7" data-testid="grok-usage-pane">
      <div className="space-y-1.5">
        <StatsHeaderLine
          actions={
            <StatsUpdatedRefresh
              updatedAt={grok?.updatedAt ?? null}
              refreshing={isRefreshing || grok?.status === 'fetching'}
              refreshLabel={t('auto.components.stats.GrokUsagePane.d4f5a6b7c8', 'Refresh')}
              refreshAriaLabel={t(
                'auto.components.stats.GrokUsagePane.i0j1k2l3m4',
                'Refresh Grok usage'
              )}
              onRefresh={handleRefresh}
            />
          }
        >
          {sourceDescription}
        </StatsHeaderLine>
        {grok?.error ? (
          <p className="text-settings-detail text-destructive">
            {formatRateLimitUserFacingError(grok.error, t)}
          </p>
        ) : null}
      </div>

      <StatGrid className="@xl:grid-cols-[1fr_1fr_1.35fr_1.25fr]">
        <StatCard
          size="lead"
          label={t('auto.components.stats.GrokUsagePane.e5a6b7c8d9', 'Weekly credits used')}
          value={weeklyPercent !== null ? `${weeklyPercent}%` : EMPTY_FIGURE}
        />
        <StatCard
          size="lead"
          label={t('auto.components.stats.GrokUsagePane.f6b7c8d9e0', 'Billing period reset')}
          value={grok?.weekly?.resetDescription ?? EMPTY_FIGURE}
        />
      </StatGrid>

      <div className="space-y-1.5">
        {grok?.usageMetadata?.authProvenance ? (
          <p className="text-settings-detail text-muted-foreground">
            {grok.usageMetadata.authProvenance}
          </p>
        ) : null}
        <SettingsTextAction onClick={openGrokAccounts}>
          {t('auto.components.stats.GrokUsagePane.a7b8c9d0e1', 'Grok account settings')}
        </SettingsTextAction>
      </div>
    </section>
  )
}
