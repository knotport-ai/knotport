import { botAgentLabel } from '@/components/bots/bot-presentation'
import { botAutomationWhen } from '../../bots/bot-automation-when'
import { AutomationWontFireNote } from './AutomationWontFireNote'
import React from 'react'
import { Button } from '@/components/ui/button'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import { formatUiAutomationSchedule } from './automation-schedule-label'
import { formatUiNarrowDuration } from '@/i18n/relative-time-format'
import { AutomationRunErrorNotice } from '../automation-page-parts'
import { AutomationPropertyCard, type AutomationProperty } from './AutomationPropertyCard'
import { indexLatestAutomationRuns } from '../../../../../shared/automation-last-run'
import type { AutomationTargetAvailability } from '../hosts/automation-target-availability-types'
import type { AutomationHostCatalogEntry } from '../hosts/automation-host-catalog-types'
import { getAutomationHostDetailDisplay } from '../hosts/automation-host-detail-display'
import { getAutomationSourceDisplay } from './automation-source-display'
import { translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { AutomationPromptDisclosure } from './AutomationPromptDisclosure'
import { automationRunErrorText } from '../runs/automation-run-error-copy'
import { getAgentLabel } from '../authoring/automation-draft-model'
import { AutomationDetailHealth } from './AutomationDetailHealth'
import { AutomationRecentRunsRail } from './AutomationRecentRunsRail'
import { AutomationsPageTitle } from '../AutomationsPageFrame'
import type { AutomationActionNotice } from '../hosts/automation-row-action-dispatch'
import type { AutomationHostRecoveryAction } from '../hosts/automation-host-status-descriptors'

type AutomationDetailProps = {
  automation: Automation | null
  runs: AutomationRun[]
  projectName: string
  workspaceName: string
  projectDefaultBaseRef: string | null
  /** The catalog entry the selected row was listed from; absent for legacy unscoped rows. */
  hostEntry?: AutomationHostCatalogEntry | null
  hostLabelById?: ReadonlyMap<string, string>
  runNowAvailability: AutomationTargetAvailability | null
  now: number
  /** Set when the history read failed; `runs` is then unknown, not empty. */
  runsNotice?: AutomationActionNotice | null
  onRecoverHistory?: (action: AutomationHostRecoveryAction) => void
  onOpenRun: (run: AutomationRun) => void
  onShowAllRuns: () => void
  /** Moves a row its host's Knotport server now serves onto that server. */
  onMigrate?: (automation: Automation) => void
  isMigrating?: boolean
}

function formatGrace(minutes: number, t: Translate = translate): string {
  if (minutes <= 0) {
    return t('auto.components.automations.AutomationDetail.noGrace', 'No grace')
  }
  if (minutes < 60) {
    return t('auto.components.automations.AutomationDetail.graceMinutes', '{{count}} minutes', {
      count: minutes,
      defaultValue_one: '{{count}} minute'
    })
  }
  const hours = minutes / 60
  return t('auto.components.automations.AutomationDetail.graceHours', '{{count}} hours', {
    count: hours,
    defaultValue_one: '{{count}} hour'
  })
}

const NO_HISTORY_RECOVERY = (): void => {}

function DetailNotice({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-inner px-3 py-2 text-xs text-badge-neutral">
      {children}
    </div>
  )
}

export function AutomationDetail({
  automation,
  runs,
  projectName,
  workspaceName,
  projectDefaultBaseRef,
  hostEntry,
  hostLabelById,
  runNowAvailability,
  now,
  runsNotice = null,
  onRecoverHistory = NO_HISTORY_RECOVERY,
  onOpenRun,
  onShowAllRuns,
  onMigrate,
  isMigrating
}: AutomationDetailProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  if (!automation) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        {t(
          'auto.components.automations.AutomationDetail.221916d93c',
          'Create an automation to start scheduling agent work.'
        )}
      </div>
    )
  }
  const agentLabel = automation.bot
    ? botAgentLabel(automation.agentId)
    : (getAgentCatalog().find((agent) => agent.id === automation.agentId)?.label ??
      automation.agentId)
  const runLocationLabel =
    automation.workspaceMode === 'new_per_run'
      ? (automation.baseBranch ??
        projectDefaultBaseRef ??
        t('auto.components.automations.AutomationDetail.projectDefault', 'Project default'))
      : workspaceName
  const sourceDisplay = getAutomationSourceDisplay(automation.sourceContext, hostLabelById, t)
  const hostDisplay = getAutomationHostDetailDisplay({
    automation,
    entry: hostEntry,
    hostLabelById
  })
  const needsMigration = Boolean(hostEntry?.servedBy)
  const latestRun = indexLatestAutomationRuns(runs).get(automation.id)
  const latestRunError =
    latestRun?.status === 'dispatch_failed'
      ? automationRunErrorText(latestRun, getAgentLabel(automation.agentId))
      : null

  const scheduleLabel = formatUiAutomationSchedule(automation.rrule, t, intlLocale)
  const metaParts = [
    { key: 'schedule', value: automation.bot ? botAutomationWhen(automation) : scheduleLabel },
    { key: 'project', value: projectName },
    { key: 'host', value: hostDisplay.label }
  ].filter((part) => Boolean(part.value))

  const scheduleProperties: AutomationProperty[] = [
    {
      key: 'schedule',
      label: t('auto.components.automations.AutomationDetail.repeats', 'Repeats'),
      value: automation.bot ? botAutomationWhen(automation) : scheduleLabel
    },
    {
      key: 'grace',
      label: t('auto.components.automations.AutomationDetail.missedRunGrace', 'Missed-run grace'),
      value: formatGrace(automation.missedRunGraceMinutes, t)
    },
    {
      key: 'precheck',
      label: t('auto.components.automations.AutomationDetail.e353ab9516', 'Precheck'),
      value: automation.precheck
        ? t(
            'auto.components.automations.AutomationDetail.precheckEnabled',
            'Enabled, {{timeout}}',
            {
              timeout: formatUiNarrowDuration(
                automation.precheck.timeoutSeconds,
                'second',
                intlLocale
              )
            }
          )
        : t('auto.components.automations.AutomationDetail.precheckNone', 'None'),
      title: automation.precheck?.command
    }
  ]

  const executionProperties: AutomationProperty[] = [
    {
      key: 'agent',
      label: t('auto.components.automations.AutomationDetail.2df8970cd5', 'Agent'),
      value: (
        <span className="flex min-w-0 items-center gap-2">
          <AgentIcon agent={automation.agentId} size={14} />
          <span className="truncate">{agentLabel}</span>
        </span>
      )
    },
    {
      key: 'host',
      label: t('auto.components.automations.AutomationDetail.host', 'Host'),
      value: hostDisplay.label,
      title: hostDisplay.title
    },
    {
      key: 'location',
      label:
        automation.workspaceMode === 'new_per_run'
          ? t('auto.components.automations.AutomationDetail.2f8baf5360', 'Create from')
          : t('auto.components.automations.AutomationDetail.5405a09b1f', 'Run location'),
      value: runLocationLabel,
      mono: automation.workspaceMode === 'new_per_run'
    },
    {
      key: 'session',
      label: t('auto.components.automations.AutomationDetail.15ea446b93', 'Session'),
      value: automation.reuseSession
        ? t('auto.components.automations.AutomationDetail.reuseLiveSession', 'Reuse live session')
        : t('auto.components.automations.AutomationDetail.freshEachRun', 'Fresh each run')
    },
    ...(sourceDisplay
      ? [
          {
            key: 'source',
            label: t('auto.components.automations.AutomationDetail.29baf8f4c2', 'Source'),
            value: sourceDisplay.label,
            title: sourceDisplay.title
          }
        ]
      : []),
    ...(automation.createdBy
      ? [
          {
            key: 'createdBy',
            label: t('auto.components.automations.AutomationDetail.createdBy', 'Created by'),
            value: (
              <span className="flex min-w-0 flex-col">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate">{automation.createdBy.name}</span>
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {automation.createdBy.pluginKey}
                  </span>
                </span>
                {automation.createdBy.endedAt ? (
                  <span className="text-xs text-muted-foreground">
                    {t(
                      'auto.components.automations.AutomationDetail.createdByEnded',
                      'Plugin removed or disabled; it must ask before changing this automation'
                    )}
                  </span>
                ) : null}
              </span>
            ),
            title: t(
              'auto.components.automations.AutomationDetail.createdByPluginTitle',
              'Plugin {{plugin}}',
              { plugin: automation.createdBy.pluginKey }
            )
          }
        ]
      : []),
    ...(automation.extraAgentArgs
      ? [
          {
            key: 'extraArgs',
            label: t('auto.components.automations.extraAgentArgs.detailLabel', 'Extra arguments'),
            value: automation.extraAgentArgs,
            title: automation.extraAgentArgs,
            mono: true
          }
        ]
      : [])
  ]

  return (
    <div className="flex w-full flex-col gap-3 pt-3">
      {/* Why: the breadcrumb shows the name and status; the heading stays for focus and screen readers. */}
      <header className="min-w-0">
        <AutomationsPageTitle title={automation.name} className="sr-only">
          {automation.name}
        </AutomationsPageTitle>
        <p className="flex min-h-5 min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {metaParts.map((part, index) => (
            <React.Fragment key={part.key}>
              {index > 0 ? <span aria-hidden="true">·</span> : null}
              <span className="min-w-0 truncate">{part.value}</span>
            </React.Fragment>
          ))}
        </p>
      </header>

      {automation.bot ? <AutomationWontFireNote automation={automation} /> : null}
      {needsMigration ? (
        <DetailNotice>
          <span className="min-w-0">
            {t(
              'auto.components.automations.AutomationDetail.migrateNotice',
              '{{host}} was upgraded to a new remote host. Migrate this automation to keep it running.',
              { host: hostEntry?.label }
            )}
          </span>
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0"
            disabled={isMigrating}
            onClick={() => onMigrate?.(automation)}
          >
            {t('auto.components.automations.AutomationDetail.migrate', 'Migrate')}
          </Button>
        </DetailNotice>
      ) : automation.executionTargetType === 'ssh' ? (
        <DetailNotice>
          {t(
            'auto.components.automations.AutomationDetail.dbef8dc110',
            'This SSH automation runs only while Knotport can reach the SSH host. If reconnect needs interactive credentials or the host is unavailable, the run is recorded as skipped.'
          )}
        </DetailNotice>
      ) : null}

      {runNowAvailability?.canRunNow === false && !needsMigration ? (
        <DetailNotice>{runNowAvailability.message}</DetailNotice>
      ) : null}

      {latestRunError ? (
        <AutomationRunErrorNotice
          label={t(
            'auto.components.automations.AutomationDetail.lastRunFailed',
            'Last run failed.'
          )}
          error={latestRunError}
        />
      ) : null}

      {/* Why: one 12-column grid, 8 | 4; both columns share their top and bottom edges. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-12">
          {/* The facts sit on the page's surface: group labels stay, a hairline splits the groups. */}
          <div className="flex min-w-0 flex-col divide-y divide-settings-divider *:py-4 *:first:pt-0 @4xl:col-span-8">
            <AutomationDetailHealth
              plain
              automation={automation}
              runs={runs}
              runsUnavailable={Boolean(runsNotice)}
              latestRun={latestRun}
              now={now}
              onOpenRun={onOpenRun}
            />
            <AutomationPromptDisclosure
              key={`${automation.id}:${automation.prompt}`}
              prompt={automation.prompt}
              plain
            />
            <AutomationPropertyCard
              title={t('auto.components.automations.AutomationDetail.18763ded26', 'Schedule')}
              properties={scheduleProperties}
              plain
            />
            <AutomationPropertyCard
              title={t('auto.components.automations.AutomationDetail.execution', 'Execution')}
              properties={executionProperties}
              plain
            />
          </div>
          <AutomationRecentRunsRail
            className="@4xl:col-span-4"
            runs={runs}
            notice={runsNotice}
            onRecoverHistory={onRecoverHistory}
            onOpenRun={onOpenRun}
            onShowAllRuns={onShowAllRuns}
          />
        </div>
      </div>
    </div>
  )
}
