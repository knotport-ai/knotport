import React from 'react'
import { ArrowUpRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { isRowActivationKey } from '@/lib/list-interaction/list-row-interaction'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import { automationRunEventSourceKey } from '../../../../../shared/automations/automation-run-row-words'
import { sayAutomationRun } from '../../native-chat/automation-run/automation-run-wording'
import {
  formatAutomationDateTime,
  formatAutomationDateTimeWithRelative
} from '../automation-page-parts'
import { formatAutomationCost, formatAutomationTokens } from './automation-usage-model'
import {
  RUN_START_DRIFT_LABEL_MS,
  getAutomationRunLaunchedAt
} from './automation-run-identity-label'
import { AutomationRunStatusLabel } from './AutomationRunStatusDot'
import { AutomationPropertyCard, type AutomationProperty } from '../details/AutomationPropertyCard'
import { AutomationRecentRunsRail } from '../details/AutomationRecentRunsRail'

const RUN_PAGE_RUN_LIMIT = 5
const NO_HISTORY_RECOVERY = (): void => {}

/** The run's workspace, opening it when it can still be opened. */
export function AutomationRunWorkspaceLink({
  workspaceName,
  workspaceActionLabel,
  onOpenWorkspace
}: {
  workspaceName: string
  workspaceActionLabel: string | null
  onOpenWorkspace: () => void
}): React.JSX.Element {
  if (!workspaceActionLabel) {
    return <span className="wrap-anywhere">{workspaceName}</span>
  }
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={
        workspaceName === workspaceActionLabel
          ? workspaceActionLabel
          : `${workspaceName}, ${workspaceActionLabel}`
      }
      className="cursor-pointer rounded-sm box-decoration-clone wrap-anywhere text-foreground outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onClick={onOpenWorkspace}
      onKeyDown={(event) => {
        if (isRowActivationKey(event)) {
          event.preventDefault()
          if (!event.repeat) {
            onOpenWorkspace()
          }
        }
      }}
    >
      {workspaceName}
      {'\u2060'}
      <ArrowUpRight
        aria-hidden="true"
        className="ml-0.5 inline size-3 align-[-0.125em] text-muted-foreground"
      />
      {'\u2060'}
    </span>
  )
}

/** The run page's right-hand column: the run's facts, where it ran, and the runs around it. */
export function AutomationRunDetailsRail({
  automation,
  run,
  runs,
  agentLabel,
  relativeNow,
  hostLabel,
  workspaceName,
  workspaceActionLabel,
  onOpenWorkspace,
  onSelectRun,
  onShowAllRuns,
  className
}: {
  automation: Automation | null
  run: AutomationRun
  /** Newest first. */
  runs: readonly AutomationRun[]
  agentLabel: string | undefined
  relativeNow: number
  hostLabel: string
  workspaceName: string | null
  workspaceActionLabel: string | null
  onOpenWorkspace: () => void
  onSelectRun: (run: AutomationRun) => void
  onShowAllRuns: () => void
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  // Why: the detail's Last run shows when a run started; when that differs from its slot, say both.
  const startedAt = getAutomationRunLaunchedAt(run)
  const startedLate =
    startedAt !== null && Math.abs(startedAt - run.scheduledFor) >= RUN_START_DRIFT_LABEL_MS
  const triggerLabel =
    run.trigger === 'manual'
      ? t('auto.components.automations.runIdentity.triggerManual', 'Run now')
      : run.trigger === 'event'
        ? sayAutomationRun(t)(automationRunEventSourceKey(run))
        : t('auto.components.automations.runIdentity.triggerScheduled', 'Scheduled')
  const usage = run.usage?.status === 'known' ? run.usage : null
  const cost = usage?.estimatedCostUsd
  const tokens = usage?.totalTokens
  const usageParts = [
    cost != null
      ? t('auto.components.automations.usage.spent', '{{spend}} spent', {
          spend: formatAutomationCost(cost, t)
        })
      : null,
    tokens != null
      ? t('auto.components.automations.usage.tokens', '{{tokens}} tokens', {
          count: tokens,
          tokens: formatAutomationTokens(tokens, intlLocale),
          defaultValue_one: '{{tokens}} token'
        })
      : null
  ].filter((part): part is string => part !== null)

  const facts: AutomationProperty[] = [
    {
      key: 'result',
      label: t('auto.components.automations.runIdentity.result', 'Result'),
      value: <AutomationRunStatusLabel status={run.status} badge />
    },
    ...(startedLate
      ? [
          {
            key: 'scheduled',
            label: t('auto.components.automations.runIdentity.scheduledLabel', 'Scheduled'),
            value: formatAutomationDateTime(run.scheduledFor, t, intlLocale)
          },
          {
            key: 'started',
            label: t('auto.components.automations.runIdentity.startedLabel', 'Started'),
            value: formatAutomationDateTimeWithRelative(startedAt, relativeNow, t, intlLocale)
          }
        ]
      : [
          {
            key: 'time',
            label: t('auto.components.automations.runIdentity.time', 'Time'),
            value: formatAutomationDateTimeWithRelative(
              run.scheduledFor,
              relativeNow,
              t,
              intlLocale
            )
          }
        ]),
    {
      key: 'trigger',
      label: t('auto.components.automations.runIdentity.trigger', 'Trigger'),
      value: triggerLabel
    },
    ...(usageParts.length > 0
      ? [
          {
            key: 'usage',
            label: t('auto.components.automations.runIdentity.usage', 'Usage'),
            value: usageParts.join(' · ')
          }
        ]
      : [])
  ]

  const execution: AutomationProperty[] = [
    ...(automation && agentLabel
      ? [
          {
            key: 'agent',
            label: t('auto.components.automations.AutomationDetail.2df8970cd5', 'Agent'),
            value: (
              <span className="flex min-w-0 items-center gap-2">
                <AgentIcon agent={automation.agentId} size={14} />
                <span className="truncate">{agentLabel}</span>
              </span>
            )
          }
        ]
      : []),
    {
      key: 'host',
      label: t('auto.components.automations.AutomationDetail.host', 'Host'),
      value: hostLabel
    },
    ...(workspaceName
      ? [
          {
            key: 'workspace',
            label: t('auto.components.automations.runIdentity.workspace', 'Workspace'),
            value: (
              <AutomationRunWorkspaceLink
                workspaceName={workspaceName}
                workspaceActionLabel={workspaceActionLabel}
                onOpenWorkspace={onOpenWorkspace}
              />
            )
          }
        ]
      : [])
  ]

  return (
    <div className={cn('flex min-w-0 flex-col gap-3', className)}>
      <AutomationPropertyCard
        title={t('auto.components.automations.runIdentity.runTitle', 'Run')}
        properties={facts}
      />
      <AutomationPropertyCard
        title={t('auto.components.automations.AutomationDetail.execution', 'Execution')}
        properties={execution}
      />
      <AutomationRecentRunsRail
        className="flex-1"
        title={t('auto.components.automations.runIdentity.runsTitle', 'Runs')}
        runs={runs}
        currentRunId={run.id}
        limit={RUN_PAGE_RUN_LIMIT}
        notice={null}
        onRecoverHistory={NO_HISTORY_RECOVERY}
        onOpenRun={onSelectRun}
        onShowAllRuns={onShowAllRuns}
      />
    </div>
  )
}
