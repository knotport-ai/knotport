import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type { CliInstallStatus } from '../../../../../../shared/cli/cli-install-types'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { KNOTPORT_CLI_SKILL_NAME } from '@/lib/skills/installation/agent-feature-skill-names'
import {
  GLOBAL_AGENT_SKILL_SOURCE_KINDS,
  useInstalledAgentSkill
} from '@/hooks/skills/discovery/useInstalledAgentSkills'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import { useMountedRef } from '@/hooks/useMountedRef'
import { cn } from '@/lib/class-names'
import { Button } from '../../../ui/button'
import { EmptyStateFailedLine } from '@/components/ui/EmptyState'
import { Label } from '../../../ui/label'
import { SkeletonText } from '../../../ui/skeleton'
import { Switch } from '../../../ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../ui/tooltip'
import { AgentSkillSetupPanel } from '../../../skills/setup/AgentSkillSetupPanel'
import { CliRegistrationDialog } from './CliRegistrationDialog'
import {
  getSelectedAgentRuntime,
  getSkillDiscoveryTargetForRuntime
} from '../../../../lib/skills/runtime/skill-runtime-command'
import { WslCliRegistration } from './WslCliRegistration'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { GENERAL_SETTING_ANCHORS } from '../../general/general-setting-anchors'
import { useCliRegistrationActions } from './use-cli-registration-actions'
import { useLocalCliSkillFreshnessName } from '../../../../hooks/skills/freshness/use-local-cli-skill-freshness-name'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { formatCliUserFacingDetail } from '@/lib/cli/cli-user-facing-detail'
import { getShowInFileManagerLabel } from '@/lib/files/os-open/local-file-manager-label'

type CliSectionProps = {
  currentPlatform: string
  settings: GlobalSettings
  wslSupportedPlatform?: boolean
  wslAvailable?: boolean
  wslCapabilitiesLoading?: boolean
}

// The command is registered on this computer, whichever host Settings shows.
const installStatuses = createAsyncCache<CliInstallStatus | null>()

function getInstallDescription(platform: string): string {
  if (platform === 'darwin') {
    return 'Register `knotport` in /usr/local/bin.'
  }
  if (platform === 'linux') {
    return 'Register `knotport-ide` in ~/.local/bin.'
  }
  if (platform === 'win32') {
    return 'Register `knotport` in your user PATH.'
  }
  return 'CLI registration is not yet available on this platform.'
}

function getFallbackCommandName(platform: string): string {
  return platform === 'linux' ? 'knotport-ide' : 'knotport'
}

export function CliSection({
  currentPlatform,
  settings,
  wslSupportedPlatform = false,
  wslAvailable = false,
  wslCapabilitiesLoading = false
}: CliSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [status, setStatus] = useCachedState<CliInstallStatus | null>(
    installStatuses,
    { host: LOCAL_EXECUTION_HOST_ID },
    null
  )
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState(false)
  const [loadError, setLoadError] = useState<unknown>(null)
  // A failed check beside a known status keeps it on screen and says so in a toast.
  const statusShown = useRef(status !== null)
  useEffect(() => {
    statusShown.current = status !== null
  }, [status])
  // Nothing is known after a failed check: the failed line is the one way to check again, and the
  // switch and refresh keep their places unseen rather than show "off".
  const statusFailed = status === null && loadError !== null
  const [dialogOpen, setDialogOpen] = useState(false)
  const mountedRef = useMountedRef()
  const lastRead = useRef(0)
  const agentRuntime = useMemo(
    () =>
      getSelectedAgentRuntime(settings, wslSupportedPlatform, wslAvailable, wslCapabilitiesLoading),
    [settings, wslAvailable, wslCapabilitiesLoading, wslSupportedPlatform]
  )
  const cliSkillFreshnessName = useLocalCliSkillFreshnessName(agentRuntime)
  const skillRuntime = useMemo(
    () => ({
      discoveryTarget: getSkillDiscoveryTargetForRuntime(agentRuntime),
      discoveryRuntimeTarget: { kind: 'local' } as const,
      bundledSkillTarget: agentRuntime.runtime === 'wsl' ? null : ({ kind: 'local' } as const)
    }),
    [agentRuntime]
  )
  const {
    installed: cliSkillDetected,
    loading: cliSkillLoading,
    error: cliSkillError,
    refresh: refreshCliSkill
  } = useInstalledAgentSkill(KNOTPORT_CLI_SKILL_NAME, {
    discoveryTarget: skillRuntime.discoveryTarget,
    runtimeTarget: skillRuntime.discoveryRuntimeTarget,
    sourceKinds: GLOBAL_AGENT_SKILL_SOURCE_KINDS
  })
  const handleStatusChange = useCallback(
    (nextStatus: CliInstallStatus): void => {
      // A read still running may have looked before this change, so its answer no longer counts.
      lastRead.current++
      if (mountedRef.current) {
        setStatus(nextStatus)
      }
    },
    [mountedRef, setStatus]
  )

  const closeDialog = useCallback((): void => setDialogOpen(false), [])
  const commandName = status?.commandName ?? getFallbackCommandName(currentPlatform)
  const { busyAction, installFailure, clearInstallFailure, install, remove } =
    useCliRegistrationActions({
      commandName,
      mountedRef,
      onStatusChange: handleStatusChange,
      onSettled: closeDialog
    })

  const refreshStatus = useCallback(async (): Promise<void> => {
    setChecking(true)
    clearInstallFailure()
    const read = ++lastRead.current
    try {
      const nextStatus = await window.api.cli.getInstallStatus()
      if (read === lastRead.current) {
        handleStatusChange(nextStatus)
        if (mountedRef.current) {
          setLoadError(null)
        }
      }
    } catch (error) {
      console.error('[cli] install status read failed', error)
      if (mountedRef.current && read === lastRead.current) {
        setLoadError(error)
        if (statusShown.current) {
          toast.error(
            translate('emptyState.settings.cliStatusRefreshFailed', 'Couldn’t refresh CLI status')
          )
        }
      }
    } finally {
      if (mountedRef.current) {
        setChecking(false)
        setChecked(true)
      }
    }
  }, [clearInstallFailure, handleStatusChange, mountedRef])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus])

  const loading = status === null && !checked
  const usualDescription = t(
    'settings.general.cli.description',
    'Knotport’s own terminals already have it.'
  )
  const pathStatusUnknown = currentPlatform === 'win32' && status?.pathConfigured === null
  const isEnabled = status?.state === 'installed' && !pathStatusUnknown
  const isSupported = status?.supported ?? false
  const isBrowserManaged = status?.unsupportedReason === 'launch_mode_unavailable'
  const revealLabel = getShowInFileManagerLabel(currentPlatform, t)
  const canRevealCommandPath =
    status?.commandPath != null && ['installed', 'stale', 'conflict'].includes(status.state)

  const shellCommandLabel = t(
    'settings.general.cli.otherTerminals',
    '{{command}} in other terminals',
    { command: commandName }
  )
  const showDiagnostics = Boolean(
    installFailure ||
    pathStatusUnknown ||
    status?.state === 'stale' ||
    status?.state === 'conflict' ||
    status?.state === 'unsupported' ||
    (status?.state === 'installed' && status.pathConfigured === false)
  )

  return (
    <div data-settings-section="cli">
      <SettingsGroup title={t('settings.general.cli.title', 'Command line')}>
        <div data-settings-row="" className="space-y-3 py-3">
          {/* The text beside its controls. A failed first check runs under the controls too, which keep
              their places unseen, so its words have the row's whole width. */}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5">
            <Label className="col-start-1 row-start-1">{shellCommandLabel}</Label>
            <div className="col-start-1 row-start-2">
              <p
                className={`text-xs ${pathStatusUnknown ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}
              >
                {statusFailed ? (
                  // The first check failed. An unseen copy of the sentence the bars stood for keeps the
                  // lines the row had at every width; the failed line is drawn over it.
                  <span aria-hidden className="invisible">
                    {usualDescription}
                  </span>
                ) : loading ? (
                  <>
                    <SkeletonText>{usualDescription}</SkeletonText>
                    <span role="status" className="sr-only">
                      {t(
                        'auto.components.settings.CliSection.d363e5929b',
                        'Checking CLI registration…'
                      )}
                    </span>
                  </>
                ) : showDiagnostics ? (
                  formatCliUserFacingDetail(status?.detail) ||
                  getInstallDescription(currentPlatform)
                ) : (
                  usualDescription
                )}
              </p>
            </div>
            {statusFailed ? (
              // Where its words don't fit even so, the title is cut short and Try again stays inside the page.
              <span className="col-span-2 col-start-1 row-start-2 min-w-0 self-start text-xs text-muted-foreground">
                <EmptyStateFailedLine
                  title={t('emptyState.settings.cliStatusLoadFailed', 'Couldn’t load CLI status')}
                  busy={checking}
                  onRetry={() => void refreshStatus()}
                />
              </span>
            ) : null}
            <div
              className={cn(
                'col-start-2 row-span-2 row-start-1 flex items-center gap-2',
                statusFailed && 'invisible'
              )}
            >
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => void refreshStatus()}
                      disabled={checking || busyAction !== null}
                      aria-label={t(
                        'auto.components.settings.CliSection.52e640f3a0',
                        'Refresh CLI status'
                      )}
                    >
                      <RefreshCw className={cn('size-3.5', checking && 'animate-spin')} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    {t('auto.components.settings.CliSection.5dae812f50', 'Refresh')}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
              {!isBrowserManaged ? (
                <Switch
                  aria-label={shellCommandLabel}
                  checked={isEnabled}
                  disabled={loading || !isSupported || pathStatusUnknown || busyAction !== null}
                  onCheckedChange={() => setDialogOpen(true)}
                  className="disabled:opacity-60"
                />
              ) : null}
            </div>
          </div>

          {showDiagnostics && status?.commandPath ? (
            <p className="text-xs text-muted-foreground">
              {t('auto.components.settings.CliSection.15eaad0d31', 'Command path:')}{' '}
              <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{status.commandPath}</code>
            </p>
          ) : null}

          {status?.state === 'stale' && status.currentTarget ? (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              {t('auto.components.settings.CliSection.b0c310ab46', 'Existing launcher target:')}{' '}
              <code>{status.currentTarget}</code>
            </p>
          ) : null}

          {status?.state === 'installed' &&
          status.pathConfigured === false &&
          status.pathDirectory ? (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              {status.pathDirectory}{' '}
              {t(
                'auto.components.settings.CliSection.7f2747f7dd',
                'is not currently visible on PATH for this shell.'
              )}
            </p>
          ) : null}

          {!isSupported && !isBrowserManaged && status?.detail ? (
            <p className="text-xs text-muted-foreground">
              {formatCliUserFacingDetail(status.detail)}
            </p>
          ) : null}

          {installFailure ? (
            <div
              role="alert"
              className="space-y-1 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <p className="font-medium">
                {t(
                  'auto.components.settings.CliSection.a2b13efa94',
                  'Failed to register `{{value0}}` in PATH.',
                  { value0: commandName }
                )}
              </p>
              <p className="leading-snug">{installFailure.reason}</p>
              {installFailure.conflictCommandPath ? (
                <p className="leading-snug">
                  {t(
                    'auto.components.settings.CliSection.installFailureConflictRemedy',
                    'Remove {{value0}} and register again if it is no longer needed.',
                    { value0: installFailure.conflictCommandPath }
                  )}
                </p>
              ) : null}
            </div>
          ) : null}

          {showDiagnostics && status?.commandPath ? (
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (status.commandPath) {
                    void window.api.shell.openPath(status.commandPath, LOCAL_EXECUTION_HOST_ID)
                  }
                }}
                disabled={!canRevealCommandPath}
                className="gap-2"
              >
                <FolderOpen className="size-3.5" />
                {revealLabel}
              </Button>
            </div>
          ) : null}
        </div>

        {!isBrowserManaged ? (
          <div id={GENERAL_SETTING_ANCHORS.cliSkill}>
            <AgentSkillSetupPanel
              variant="row"
              title={t('settings.general.cli.skillTitle', 'Knotport skill for agents')}
              description={t(
                'auto.components.settings.CliSection.e8012c03a1',
                'Let agents use Knotport workspace, terminal and progress commands.'
              )}
              skillNames={[KNOTPORT_CLI_SKILL_NAME]}
              target={skillRuntime.bundledSkillTarget}
              // COMPAT(wsl-bridge): removed when WSL runs as a knotportd host.
              terminalRuntime={agentRuntime}
              installed={cliSkillDetected}
              loading={cliSkillLoading}
              error={cliSkillError}
              onRecheck={refreshCliSkill}
              freshnessSkillName={cliSkillFreshnessName}
            />
          </div>
        ) : null}

        <WslCliRegistration currentPlatform={currentPlatform} />
      </SettingsGroup>

      <CliRegistrationDialog
        busyAction={busyAction}
        commandName={commandName}
        commandPath={status?.commandPath}
        isEnabled={isEnabled}
        isSupported={isSupported}
        onInstall={install}
        onOpenChange={setDialogOpen}
        onRemove={remove}
        open={dialogOpen}
      />
    </div>
  )
}
