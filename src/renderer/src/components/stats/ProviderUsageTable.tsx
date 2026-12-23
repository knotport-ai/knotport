import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { StatusBadge } from '../ui/status-badge'
import { Switch } from '../ui/switch'
import { activityCountLabel } from './usage-count-labels'
import { EMPTY_FIGURE, formatPercent } from './usage-formatters'
import { formatUsageCost, formatUsageTokens } from './usage-overview-model'
import type { UsageProviderId, UsageProviderOverview } from './usage-overview-types'

const NUMBER_CELL_CLASS = 'pl-5 text-right whitespace-nowrap'
// A narrow page keeps the figures that matter most.
const SECONDARY_COLUMN_CLASS = 'hidden @xl:table-cell'

function enableLabel(id: UsageProviderId, t: Translate): string {
  switch (id) {
    case 'claude':
      return t('auto.components.stats.ClaudeUsagePane.424cd50412', 'Enable Claude usage analytics')
    case 'codex':
      return t('auto.components.stats.CodexUsagePane.f7c1affbd5', 'Enable Codex usage analytics')
    case 'opencode':
      return t(
        'auto.components.stats.OpenCodeUsagePane.f04131b3be',
        'Enable OpenCode usage analytics'
      )
    case 'muse':
      return t('auto.components.stats.MuseUsagePane.enableLabel', 'Enable Muse usage analytics')
  }
}

function ProviderStatus({
  provider,
  known
}: {
  provider: UsageProviderOverview
  known: boolean
}): React.JSX.Element {
  const t = useTranslate()
  if (!known) {
    return <span className="text-settings-detail text-muted-foreground">{EMPTY_FIGURE}</span>
  }
  if (!provider.enabled) {
    return (
      <StatusBadge>
        {t('auto.components.stats.usage.overview.sections.statusOff', 'Off')}
      </StatusBadge>
    )
  }
  return provider.isScanning ? (
    <StatusBadge tone="progress">
      {t('auto.components.stats.usage.overview.sections.statusScanning', 'Scanning')}
    </StatusBadge>
  ) : (
    <StatusBadge tone="success">
      {t('auto.components.stats.usage.overview.sections.statusEnabled', 'Enabled')}
    </StatusBadge>
  )
}

/** Providers as rows on the page, so any figure can be compared down its column. */
export function ProviderUsageTable({
  providers,
  totalTokens,
  isKnown,
  onEnabledChange
}: {
  providers: readonly UsageProviderOverview[]
  totalTokens: number
  isKnown: (id: UsageProviderId) => boolean
  onEnabledChange: (id: UsageProviderId, enabled: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  return (
    <table className="w-full text-settings-body tabular-nums">
      <thead>
        <tr className="text-settings-detail text-muted-foreground">
          <th className="w-full">
            <span className="sr-only">
              {t('auto.components.stats.UsageOverviewPane.33f7b043d2', 'Providers')}
            </span>
          </th>
          <th className={cn(NUMBER_CELL_CLASS, 'pb-1.5 font-normal')}>
            {t('stats.tokens', 'Tokens')}
          </th>
          <th className={cn(NUMBER_CELL_CLASS, SECONDARY_COLUMN_CLASS, 'pb-1.5 font-normal')}>
            {t('stats.share', 'Share')}
          </th>
          <th className={cn(NUMBER_CELL_CLASS, 'pb-1.5 font-normal')}>
            {t('stats.sessions', 'Sessions')}
          </th>
          <th className={cn(NUMBER_CELL_CLASS, SECONDARY_COLUMN_CLASS, 'pb-1.5 font-normal')}>
            {t('stats.activity', 'Activity')}
          </th>
          <th className={cn(NUMBER_CELL_CLASS, 'pb-1.5 font-normal')}>
            {t('auto.components.stats.UsageOverviewPane.0eaf937335', 'Est. cost')}
          </th>
          <th>
            <span className="sr-only">{t('stats.tracking', 'Tracking')}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {providers.map((provider) => {
          const figure = (value: string): string => (provider.hasData ? value : EMPTY_FIGURE)
          const numberCell = cn(
            NUMBER_CELL_CLASS,
            provider.hasData ? 'text-foreground' : 'text-muted-foreground'
          )
          const known = isKnown(provider.id)
          return (
            <tr key={provider.id} className="border-t border-settings-divider">
              <td className="max-w-0 py-2.5">
                <div className="flex min-w-0 items-center gap-3.5">
                  <AgentIcon agent={provider.id} size={18} className="shrink-0" />
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="truncate font-medium text-foreground">{provider.label}</span>
                      <ProviderStatus provider={provider} known={known} />
                    </div>
                    <p className="mt-0.5 truncate text-settings-detail text-muted-foreground">
                      {[
                        provider.topModel ??
                          t(
                            'auto.components.stats.usage.overview.sections.3de9bf87fc',
                            'No model yet'
                          ),
                        provider.topProject
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {provider.lastScanError ? (
                      <p className="mt-0.5 truncate text-settings-detail text-destructive">
                        {provider.lastScanError}
                      </p>
                    ) : null}
                  </div>
                </div>
              </td>
              <td className={cn(numberCell, 'font-semibold')}>
                {figure(formatUsageTokens(provider.totalTokens, intlLocale))}
              </td>
              <td className={cn(numberCell, SECONDARY_COLUMN_CLASS)}>
                {figure(formatPercent(totalTokens > 0 ? provider.totalTokens / totalTokens : null))}
              </td>
              <td className={numberCell}>{figure(provider.sessions.toLocaleString(intlLocale))}</td>
              <td className={cn(numberCell, SECONDARY_COLUMN_CLASS)}>
                {figure(
                  activityCountLabel(provider.activityCount, provider.activityLabel, t, intlLocale)
                )}
              </td>
              <td className={numberCell}>{figure(formatUsageCost(provider.estimatedCostUsd))}</td>
              <td className="pl-5 text-right align-middle">
                <Switch
                  className="align-middle"
                  checked={provider.enabled}
                  disabled={!known}
                  aria-label={enableLabel(provider.id, t)}
                  onCheckedChange={(enabled) => onEnabledChange(provider.id, enabled)}
                />
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
