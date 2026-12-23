import { useEffect, useState } from 'react'
import { useAppStore } from '../../store'
import { StatCard, StatGrid } from './StatCard'
import { ClaudeUsagePane } from './ClaudeUsagePane'
import { CodexUsagePane } from './CodexUsagePane'
import { GrokUsagePane } from './GrokUsagePane'
import { OpenCodeUsagePane } from './OpenCodeUsagePane'
import { MuseUsagePane } from './MuseUsagePane'
import { UsageOverviewPane } from './UsageOverviewPane'
import {
  StatsHostCaption,
  StatsHostScope,
  StatsHostTooOldNotice,
  type StatsHost
} from './StatsHostScope'
import { usageHostKey } from '../../store/slices/usage/usage-host'
import type { StatsHostUsageSupport } from '../../store/slices/process-stats/stats'
import { ClaudeUsageLoadingState } from './ClaudeUsageLoadingState'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { SettingsPageHeading } from '../settings/navigation/SettingsHeader'
import { SettingsSegmentedControl } from '../settings/form-controls/SettingsSegmentedControl'
import { StatsHeaderLine } from './StatsHeaderLine'
export { getStatsPaneSearchEntries } from './stats-search'

function formatDuration(ms: number): string {
  if (ms <= 0) {
    return '0m'
  }

  const totalMinutes = Math.floor(ms / 60_000)
  const totalHours = Math.floor(totalMinutes / 60)
  const totalDays = Math.floor(totalHours / 24)
  const remainingHours = totalHours % 24
  const remainingMinutes = totalMinutes % 60

  if (totalDays > 0) {
    return `${totalDays}d ${remainingHours}h`
  }
  if (totalHours > 0) {
    return `${totalHours}h ${remainingMinutes}m`
  }
  return `${totalMinutes}m`
}

function formatTrackingSince(
  timestamp: number | null,
  t: Translate = translate,
  intlLocale: string = getIntlLocale()
): string {
  if (!timestamp) {
    return ''
  }
  const date = new Date(timestamp)
  return t('auto.components.stats.StatsPane.trackingSince', 'Tracking since {{value0}}', {
    value0: date.toLocaleDateString(intlLocale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    })
  })
}

type UsageTab = 'overview' | 'claude' | 'codex' | 'opencode' | 'muse' | 'grok'

const USAGE_ANALYTICS_OPTIONS = [
  {
    id: 'overview',
    get label() {
      return translate('auto.components.stats.StatsPane.b2cf4310ce', 'Overview')
    }
  },
  {
    id: 'claude',
    get label() {
      return translate('auto.components.stats.StatsPane.85457c02fe', 'Claude')
    }
  },
  {
    id: 'codex',
    get label() {
      return translate('auto.components.stats.StatsPane.7d26110cea', 'Codex')
    }
  },
  {
    id: 'opencode',
    get label() {
      return translate('auto.components.stats.StatsPane.1e696db2f6', 'OpenCode')
    }
  },
  {
    id: 'muse',
    get label() {
      return translate('auto.lib.agent.catalog.muse_label', 'Muse')
    }
  },
  {
    id: 'grok',
    get label() {
      return translate('auto.components.stats.StatsPane.grokUsageTab', 'Grok')
    }
  }
] as const satisfies readonly { id: UsageTab; label: string }[]

const LOCAL_STATS_HOST: StatsHost = { target: { kind: 'local' }, name: null }

type StatsPaneProps = {
  title: string
  description: string
  host?: StatsHost
}

/** Stats & Usage for the host picked in Settings; this computer when none is. Draws its own page
 *  header, since the provider tabs and the shown figures' refresh sit on the title's lines. */
export function StatsPane(props: StatsPaneProps): React.JSX.Element {
  // A new host starts on Overview again.
  return <StatsHostPane key={usageHostKey((props.host ?? LOCAL_STATS_HOST).target)} {...props} />
}

function StatsHostPane({
  title,
  description,
  host = LOCAL_STATS_HOST
}: StatsPaneProps): React.JSX.Element {
  const t = useTranslate()
  const [activeUsageTab, setActiveUsageTab] = useState<UsageTab>('overview')
  // Grok credits come from this computer's status bar, so a remote host has no Grok tab.
  const usageOptions = host.name
    ? USAGE_ANALYTICS_OPTIONS.filter((option) => option.id !== 'grok')
    : USAGE_ANALYTICS_OPTIONS
  const activeUsageOption =
    usageOptions.find((option) => option.id === activeUsageTab) ?? usageOptions[0]
  return (
    <div>
      <SettingsPageHeading
        title={title}
        action={
          <div data-testid="usage-provider-select">
            <SettingsSegmentedControl
              wrap
              ariaLabel={t(
                'auto.components.stats.StatsPane.42d3e0bdf7',
                'Usage analytics provider: {{value0}}',
                { value0: activeUsageOption.label }
              )}
              value={activeUsageTab}
              onChange={setActiveUsageTab}
              options={usageOptions.map((option) => ({ value: option.id, label: option.label }))}
            />
          </div>
        }
      />
      <StatsHostScope host={host}>
        {(usageSupport, view) => (
          <StatsPaneContent
            description={description}
            hostName={host.name}
            usageSupport={usageSupport}
            view={view}
            activeUsageTab={activeUsageTab}
            activeUsageLabel={activeUsageOption.label}
          />
        )}
      </StatsHostScope>
    </div>
  )
}

/** What agents have done on this host, apart from any provider's token logs. */
function ActivityFigures(): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const summary = useAppStore((s) => s.statsSummary)
  if (!summary) {
    return null
  }
  if (summary.totalAgentsSpawned === 0 && summary.totalPRsCreated === 0) {
    return (
      <p className="text-settings-body text-muted-foreground">
        {t(
          'auto.components.stats.StatsPane.73ed07859c',
          'Start your first agent to begin tracking'
        )}
      </p>
    )
  }
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
      <StatGrid className="grid-cols-3">
        <StatCard
          size="lead"
          label={t('auto.components.stats.StatsPane.9dbec9e675', 'Agents spawned')}
          value={summary.totalAgentsSpawned.toLocaleString(intlLocale)}
        />
        <StatCard
          size="lead"
          label={t('auto.components.stats.StatsPane.1c96f433e2', 'Time agents worked')}
          value={formatDuration(summary.totalAgentTimeMs)}
        />
        <StatCard
          size="lead"
          label={t('auto.components.stats.StatsPane.a58aba506f', 'PRs created')}
          value={summary.totalPRsCreated.toLocaleString(intlLocale)}
        />
      </StatGrid>
      <p className="text-settings-detail text-muted-foreground">
        {formatTrackingSince(summary.firstEventAt, t, intlLocale)}
      </p>
    </div>
  )
}

function StatsPaneContent({
  description,
  hostName,
  usageSupport,
  view,
  activeUsageTab,
  activeUsageLabel
}: {
  description: string
  hostName: string | null
  usageSupport: StatsHostUsageSupport
  /** The store's view of this host; a new one (contact returned) reads it again. */
  view: number
  activeUsageTab: UsageTab
  activeUsageLabel: string
}): React.JSX.Element {
  const fetchStatsSummary = useAppStore((s) => s.fetchStatsSummary)
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)

  useEffect(() => {
    recordFeatureInteraction('usage-tracking')
  }, [recordFeatureInteraction])

  useEffect(() => {
    void fetchStatsSummary()
  }, [view, fetchStatsSummary])

  const isOverview = activeUsageTab === 'overview'
  const hostCaption = hostName ? <StatsHostCaption name={hostName} /> : null
  if (usageSupport === 'checking' || (usageSupport === 'unsupported' && hostName)) {
    return (
      <div className="space-y-7">
        {isOverview || usageSupport !== 'checking' ? (
          <StatsHeaderLine>
            <p>{description}</p>
          </StatsHeaderLine>
        ) : null}
        {hostCaption}
        {isOverview ? <ActivityFigures /> : null}
        {usageSupport === 'unsupported' && hostName ? (
          <StatsHostTooOldNotice name={hostName} />
        ) : isOverview ? null : (
          // Panes would start reads before the host says whether it can answer them.
          <ClaudeUsageLoadingState title={activeUsageLabel} />
        )}
      </div>
    )
  }

  // Mount only the active panel to avoid hidden layout/focus churn jittering the scroll-tracked settings page.
  return (
    <div key={view}>
      {activeUsageTab === 'overview' ? (
        <UsageOverviewPane
          description={description}
          activity={
            <>
              {hostCaption}
              <ActivityFigures />
            </>
          }
        />
      ) : activeUsageTab === 'claude' ? (
        <ClaudeUsagePane />
      ) : activeUsageTab === 'codex' ? (
        <CodexUsagePane />
      ) : activeUsageTab === 'opencode' ? (
        <OpenCodeUsagePane />
      ) : activeUsageTab === 'muse' ? (
        <MuseUsagePane />
      ) : (
        <GrokUsagePane />
      )}
    </div>
  )
}
