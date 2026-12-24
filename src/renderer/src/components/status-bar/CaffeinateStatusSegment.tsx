import { useEffect, useState } from 'react'
import { STATUS_POPOVER_PLACEMENT } from '@/components/status-bar/popover/status-popover-placement'
import { AwakeFace } from './AwakeFace'
import {
  StatusPopoverHeader,
  STATUS_POPOVER_ROW_SUBTITLE,
  STATUS_POPOVER_ROW_TITLE,
  StatusPopoverSection
} from './popover/status-popover-parts'
import { cn } from '@/lib/class-names'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  getAgentAwakeModeDescription,
  getAgentAwakeModeLabel,
  getAgentAwakeTitle
} from '../settings/agents/behavior/agent-awake-copy'
import {
  computerAwakeSettingsForMode,
  normalizeComputerAwakeMode,
  type ComputerAwakeMode,
  type ComputerAwakeStatus
} from '../../../../shared/app-lifecycle/computer-awake-mode'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from './composition/status-bar-context-menu-policy'

const INACTIVE_STATUS: ComputerAwakeStatus = {
  mode: 'off',
  active: false
}

function activityLabel(active: boolean, t: Translate = translate): string {
  return active
    ? t('auto.components.status.bar.CaffeinateStatusSegment.active', 'Active')
    : t('auto.components.status.bar.CaffeinateStatusSegment.inactive', 'Inactive')
}

function tooltipLabel(mode: ComputerAwakeMode, active: boolean, t: Translate = translate): string {
  if (mode === 'on') {
    return t(
      'auto.components.status.bar.CaffeinateStatusSegment.tooltipOn',
      'Keep computer awake: On'
    )
  }
  if (mode === 'auto') {
    return active
      ? t(
          'auto.components.status.bar.CaffeinateStatusSegment.tooltipAutoActive',
          'Keep computer awake: Active'
        )
      : t(
          'auto.components.status.bar.CaffeinateStatusSegment.tooltipAutoIdle',
          'Keep computer awake: Idle'
        )
  }
  return t(
    'auto.components.status.bar.CaffeinateStatusSegment.tooltipOff',
    'Keep computer awake: Off'
  )
}

export function CaffeinateStatusSegment(): React.JSX.Element | null {
  const t = useTranslate()
  const blocked = useKnotportTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.keepAwake)
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const configuredMode = normalizeComputerAwakeMode(
    settings?.computerAwakeMode,
    settings?.keepComputerAwakeWhileAgentsRun
  )
  const [serviceStatus, setServiceStatus] = useState<ComputerAwakeStatus>(INACTIVE_STATUS)

  useEffect(() => {
    let mounted = true
    const unsubscribe = window.api.agentAwake.onChanged((status) => {
      if (mounted) {
        setServiceStatus(status)
      }
    })
    void window.api.agentAwake
      .getStatus()
      .then((status) => {
        if (mounted) {
          setServiceStatus(status)
        }
      })
      .catch(() => {})
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  if (!isLocalDesktopHost() || blocked) {
    return null
  }

  const mode = serviceStatus.mode === configuredMode ? serviceStatus.mode : configuredMode
  const active =
    serviceStatus.mode === configuredMode ? serviceStatus.active : configuredMode === 'on'
  const title = getAgentAwakeTitle(t)
  const statusText = `${getAgentAwakeModeLabel(mode, t)} · ${activityLabel(active, t)}`
  const ariaLabel = t(
    'auto.components.status.bar.CaffeinateStatusSegment.ariaLabel',
    '{{title}}, {{status}}',
    { title, status: statusText }
  )

  const setMode = (nextMode: string): void => {
    void updateSettings(computerAwakeSettingsForMode(normalizeComputerAwakeMode(nextMode)))
  }

  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
              className="inline-flex cursor-pointer items-center rounded px-1 py-0.5 text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground"
              aria-label={ariaLabel}
            >
              {/* Icon only: the mode and whether it is keeping awake are in the tooltip and menu. */}
              <AwakeFace
                mode={mode}
                active={active}
                className={cn('-m-px size-3.5', active && 'text-foreground')}
              />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          {tooltipLabel(mode, active, t)}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        side="top"
        align="end"
        {...STATUS_POPOVER_PLACEMENT}
        surface="status"
        className="w-[304px] max-w-[calc(100vw-1rem)]"
      >
        <StatusPopoverHeader title={title}>
          <span className={STATUS_POPOVER_ROW_SUBTITLE}>{statusText}</span>
        </StatusPopoverHeader>
        <DropdownMenuRadioGroup value={mode} onValueChange={setMode}>
          <StatusPopoverSection>
            {(['on', 'auto', 'off'] as const).map((option) => {
              const label = getAgentAwakeModeLabel(option, t)
              const description = getAgentAwakeModeDescription(option, t)
              return (
                <DropdownMenuRadioItem
                  key={option}
                  value={option}
                  indicator="trailing-dot"
                  textValue={label}
                >
                  <AwakeFace
                    mode={option}
                    className="-mx-px size-4 text-(--status-popover-secondary) group-data-[state=checked]/status-choice:text-badge-info"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={STATUS_POPOVER_ROW_TITLE}>{label}</span>
                    <span className={STATUS_POPOVER_ROW_SUBTITLE}>
                      <span className="truncate" title={description}>
                        {description}
                      </span>
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              )
            })}
          </StatusPopoverSection>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
