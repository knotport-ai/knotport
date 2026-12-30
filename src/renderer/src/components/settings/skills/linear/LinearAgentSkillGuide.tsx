import type { ReactNode } from 'react'
import { Check, Circle, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/status-badge'
import { SwapLabel } from '@/components/ui/swap-label'
import {
  TASK_PROVIDER_SETUP_STATUS_TONE,
  getTaskProviderCompletedSteps,
  getTaskProviderSetupStatus,
  type TaskProviderReadiness
} from '../../tasks/task-source-setup-state'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../section-layout/SettingsGroup'

/** The guide renders the skill row, so unlike other providers those facts are required. */
export type LinearSetupReadiness = TaskProviderReadiness & {
  skillInstalled: boolean
  skillChecking: boolean
  skillUnverifiable: boolean
}

type LinearAgentSkillGuideProps = {
  readiness: LinearSetupReadiness
  onOpenTaskSources: () => void
  onManageLinearAccess: () => void
  // Render install/update once inside step 2 instead of duplicating an Agent skill section.
  skillPanel: ReactNode
}

function SetupStatusIcon({
  done,
  checking,
  unverifiable
}: {
  done: boolean
  checking: boolean
  unverifiable?: boolean
}): React.JSX.Element {
  // Reserve size-5 so status changes cannot shift the column.
  if (checking) {
    return (
      <span className="flex size-5 items-center justify-center text-muted-foreground">
        <Circle className="size-3.5 animate-pulse motion-reduce:animate-none" />
      </span>
    )
  }
  // Unverified scans prove neither completion nor failure; test before done/pending.
  if (unverifiable) {
    return (
      <span className="flex size-5 items-center justify-center rounded-full border border-border/70 text-muted-foreground">
        <TriangleAlert className="size-3" />
      </span>
    )
  }
  if (done) {
    return (
      <span className="flex size-5 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
        <Check className="size-3" />
      </span>
    )
  }
  return (
    <span className="flex size-5 items-center justify-center rounded-full border border-border/70 text-muted-foreground">
      <Circle className="size-2.5" />
    </span>
  )
}

/** Every state is laid out, so the heading beside the badge keeps its width while the checks run. */
function LinearSetupStatus({ readiness }: { readiness: LinearSetupReadiness }): React.JSX.Element {
  const t = useTranslate()
  // Share arithmetic and card precedence with Task Sources, so both setup surfaces agree and an unverified
  // skill cannot outrank a confirmed unfinished step.
  const { completed, total } = getTaskProviderCompletedSteps(readiness)
  const status = getTaskProviderSetupStatus(readiness)
  const active =
    status === 'checking' || status === 'ready' || status === 'skill-unverified'
      ? status
      : 'progress'
  return (
    <SwapLabel
      active={active}
      align="end"
      options={{
        checking: (
          <StatusBadge busy={active === 'checking'}>
            {t('auto.components.settings.LinearAgentSkillGuide.setupChecking', 'Checking…')}
          </StatusBadge>
        ),
        ready: (
          <StatusBadge tone="success">
            {t('auto.components.settings.LinearAgentSkillGuide.setupReady', 'All set')}
          </StatusBadge>
        ),
        // Report confirmed facts; unverifiable absence must not count as user failure.
        'skill-unverified': (
          <span className="flex items-center gap-2">
            <StatusBadge tone="warning">
              {t('auto.components.settings.LinearAgentSkillGuide.setupUnverified', 'Cannot verify')}
            </StatusBadge>
            {/* Retain the confirmed count when the status label omits it. */}
            <StatusBadge variant="tag">{`${completed}/${total}`}</StatusBadge>
          </span>
        ),
        progress: (
          <StatusBadge tone={TASK_PROVIDER_SETUP_STATUS_TONE[status]}>
            {t(
              'auto.components.settings.LinearAgentSkillGuide.setupProgress',
              '{{done}} of {{total}} ready',
              { done: completed, total }
            )}
          </StatusBadge>
        )
      }}
    />
  )
}

export function LinearAgentSkillGuide({
  readiness,
  onOpenTaskSources,
  onManageLinearAccess,
  skillPanel
}: LinearAgentSkillGuideProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <SettingsGroup
      title={t('auto.components.settings.LinearAgentSkillGuide.setupTitle', 'Setup checklist')}
      description={t(
        'auto.components.settings.LinearAgentSkillGuide.setupBody',
        'All three are required for the full Tasks + agent loop. First-time path is also under Task Sources.'
      )}
      action={<LinearSetupStatus readiness={readiness} />}
    >
      <div className="divide-y divide-settings-divider">
        <div className="flex flex-wrap items-start gap-3 py-3">
          <div className="mt-0.5">
            <SetupStatusIcon done={readiness.connected} checking={readiness.checking} />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {t(
                'auto.components.settings.LinearAgentSkillGuide.setupConnectTitle',
                '1. Connect Linear'
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                'auto.components.settings.LinearAgentSkillGuide.setupConnectBody',
                'Personal API key so Knotport can list issues and open linked workspaces.'
              )}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant={readiness.connected ? 'outline' : 'default'}
            className="shrink-0"
            onClick={onManageLinearAccess}
          >
            <SwapLabel
              align="center"
              active={readiness.connected ? 'manage' : 'add'}
              options={{
                manage: t(
                  'auto.components.settings.LinearAgentSkillGuide.manageKeys',
                  'Manage keys'
                ),
                add: t('auto.components.settings.LinearAgentSkillGuide.addAccess', 'Add access')
              }}
            />
          </Button>
        </div>

        <div className="space-y-3 py-3">
          <div className="flex flex-wrap items-start gap-3">
            <div className="mt-0.5">
              <SetupStatusIcon
                done={readiness.skillInstalled}
                checking={readiness.skillChecking}
                unverifiable={readiness.skillUnverifiable}
              />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-medium text-foreground">
                {t(
                  'auto.components.settings.LinearAgentSkillGuide.setupSkillTitle',
                  '2. Install the agent skill'
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(
                  'auto.components.settings.LinearAgentSkillGuide.setupSkillBody',
                  'Gives coding agents /knotport-linear for reading, updates, triage, and attaching pull or merge requests.'
                )}
              </p>
            </div>
          </div>
          {skillPanel}
        </div>

        <div className="flex flex-wrap items-start gap-3 py-3">
          <div className="mt-0.5">
            <SetupStatusIcon done={readiness.visible} checking={false} />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {t(
                'auto.components.settings.LinearAgentSkillGuide.setupVisibleTitle',
                '3. Show Linear in Tasks'
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                'auto.components.settings.LinearAgentSkillGuide.setupVisibleBody',
                'Keeps Linear in the Tasks source picker and sidebar shortcuts.'
              )}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant={readiness.visible ? 'outline' : 'default'}
            className="shrink-0"
            onClick={onOpenTaskSources}
          >
            {t('auto.components.settings.LinearAgentSkillGuide.c5cd02806b', 'Task sources')}
          </Button>
        </div>
      </div>
    </SettingsGroup>
  )
}
