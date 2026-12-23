import { useId, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { StatusBadge } from '@/components/ui/status-badge'
import { Button } from '@/components/ui/button'
import { Collapse } from '@/components/ui/collapse'
import { cn } from '@/lib/class-names'
import { ShowInTasksSwitch } from './TaskSourceShowInTasksStep'
import {
  TASK_PROVIDER_SETUP_STATUS_TONE,
  getTaskProviderCompletedSteps,
  getTaskProviderSetupStatus,
  isTaskProviderChecking,
  type TaskProviderReadiness,
  type TaskProviderSetupStatus
} from './task-source-setup-state'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'

type TaskSourceProviderCardProps = {
  icon: ReactNode
  name: string
  description: string
  readiness: TaskProviderReadiness
  visible: boolean
  canHide: boolean
  defaultExpanded: boolean
  onToggleVisible: () => void
  children?: ReactNode
}

function getSetupStatusLabel(status: TaskProviderSetupStatus, t: Translate = translate): string {
  switch (status) {
    case 'checking':
      return t('auto.components.settings.TaskSourceProviderCard.statusChecking', 'Checking…')
    case 'ready':
      return t('auto.components.settings.TaskSourceProviderCard.statusReady', 'Ready')
    case 'connect-required':
      return t(
        'auto.components.settings.TaskSourceProviderCard.statusConnectRequired',
        'Connect required'
      )
    case 'skill-required':
      return t(
        'auto.components.settings.TaskSourceProviderCard.statusSkillRequired',
        'Skill required'
      )
    case 'skill-unverified':
      return t('auto.components.settings.TaskSourceProviderCard.statusUnverified', 'Cannot verify')
    case 'unavailable':
      return t(
        'auto.components.settings.TaskSourceProviderCard.statusUnavailable',
        'Status unavailable'
      )
    case 'hidden':
      return t('auto.components.settings.TaskSourceProviderCard.d2d9e9707b', 'Hidden from tasks')
    case 'incomplete':
      return t('auto.components.settings.TaskSourceProviderCard.statusIncomplete', 'Needs setup')
  }
}

export function TaskSourceProviderCard({
  icon,
  name,
  description,
  readiness,
  visible,
  canHide,
  defaultExpanded,
  onToggleVisible,
  children
}: TaskSourceProviderCardProps): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [lastDefaultExpanded, setLastDefaultExpanded] = useState(defaultExpanded)
  // Automatic readiness updates may open cards but cannot close a card the user is using.
  if (lastDefaultExpanded !== defaultExpanded) {
    setLastDefaultExpanded(defaultExpanded)
    if (defaultExpanded) {
      setExpanded(true)
    }
  }
  const status = getTaskProviderSetupStatus(readiness)
  const progress = getTaskProviderCompletedSteps(readiness)
  const showsStepCount =
    !isTaskProviderChecking(readiness) &&
    status !== 'ready' &&
    status !== 'unavailable' &&
    status !== 'hidden'
  const setupId = useId()

  return (
    <div>
      <div className="flex items-center gap-3 py-3">
        <span
          className={cn(
            'flex size-4 shrink-0 items-center justify-center self-start pt-0.5',
            !readiness.connected && 'text-muted-foreground'
          )}
        >
          {icon}
        </span>

        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          <div className="min-w-0 flex-1 basis-60 space-y-0.5">
            <p className="text-sm font-medium text-foreground">{name}</p>
            <p className="text-xs text-muted-foreground">{description}</p>
          </div>
          <StatusBadge tone={TASK_PROVIDER_SETUP_STATUS_TONE[status]} busy={status === 'checking'}>
            {getSetupStatusLabel(status, t)}
            {showsStepCount
              ? ` · ${t('settings.taskSources.stepsDone', '{{completed}} of {{total}} steps done', progress)}`
              : null}
          </StatusBadge>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* Open setup steps end with this same switch, so the row drops its own. */}
          {!expanded ? (
            <ShowInTasksSwitch
              providerLabel={name}
              visible={visible}
              canHide={canHide}
              onToggleVisible={onToggleVisible}
            />
          ) : null}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-expanded={expanded}
            aria-controls={setupId}
            aria-label={
              expanded
                ? t(
                    'auto.components.settings.TaskSourceProviderCard.collapseSetup',
                    'Collapse {{provider}} setup steps',
                    { provider: name }
                  )
                : t(
                    'auto.components.settings.TaskSourceProviderCard.expandSetup',
                    'Show {{provider}} setup steps',
                    { provider: name }
                  )
            }
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronRight
              className={cn(
                'size-4 transition-transform motion-reduce:transition-none',
                expanded && 'rotate-90'
              )}
            />
          </Button>
        </div>
      </div>

      <Collapse open={expanded} id={setupId}>
        <div className="border-t border-settings-divider py-1 pl-7">{children}</div>
      </Collapse>
    </div>
  )
}
