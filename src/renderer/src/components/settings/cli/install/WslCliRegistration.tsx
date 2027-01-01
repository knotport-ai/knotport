import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type { CliInstallStatus } from '../../../../../../shared/cli/cli-install-types'
import { useWindowsTerminalCapabilities } from '@/runtime/hosts/capabilities/windows-terminal-capabilities'
import { useMountedRef } from '@/hooks/useMountedRef'
import { Button } from '../../../ui/button'
import { EmptyStateFailedLine } from '@/components/ui/EmptyState'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'
import { Label } from '../../../ui/label'
import { Switch } from '../../../ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../ui/tooltip'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { formatCliUserFacingDetail } from '@/lib/cli/cli-user-facing-detail'
import { cn } from '@/lib/class-names'

type WslCliRegistrationProps = {
  currentPlatform: string
}

export function WslCliRegistration({
  currentPlatform
}: WslCliRegistrationProps): React.JSX.Element | null {
  const t = useTranslate()
  const [status, setStatus] = useState<CliInstallStatus | null>(null)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [loading, setLoading] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [busyAction, setBusyAction] = useState<'install' | 'remove' | null>(null)
  const mountedRef = useMountedRef()
  const statusShown = useRef(status !== null)
  // Only the newest read speaks, so an older one can't put back what a later one replaced.
  const lastRead = useRef(0)
  useEffect(() => {
    statusShown.current = status !== null
  }, [status])
  const { wslAvailable } = useWindowsTerminalCapabilities(currentPlatform === 'win32')
  const showWslCli = currentPlatform === 'win32' && wslAvailable

  // Mount reads must not start a stopped distro; the refresh button is a user act that may.
  const refreshStatus = useCallback(
    async (wakeWslDistro = false): Promise<void> => {
      const read = ++lastRead.current
      setLoading(true)
      try {
        const next = await window.api.cli.getWslInstallStatus(
          wakeWslDistro ? { wakeWslDistro: true } : undefined
        )
        if (mountedRef.current && read === lastRead.current) {
          setStatus(next)
          setLoadError(null)
        }
      } catch (error) {
        console.error('[cli] WSL install status read failed', error)
        if (mountedRef.current && read === lastRead.current) {
          setLoadError(error)
          // A known status stays on screen and Refresh stays the one way to check again.
          if (statusShown.current) {
            toast.error(
              translate('emptyState.settings.cliStatusRefreshFailed', 'Couldn’t refresh CLI status')
            )
          }
        }
      } finally {
        if (mountedRef.current && read === lastRead.current) {
          setLoading(false)
        }
      }
    },
    [mountedRef]
  )

  useEffect(() => {
    if (showWslCli) {
      void refreshStatus()
    }
  }, [refreshStatus, showWslCli])

  if (!showWslCli) {
    return null
  }

  const isEnabled = status?.state === 'installed'
  const isSupported = status?.supported ?? false
  const commandName = status?.commandName ?? 'knotport-ide'
  // Nothing is known after a failed first check: the failed line is the one way to check again, and
  // the switch and refresh keep their places unseen rather than show "off".
  const statusFailed = status === null && loadError !== null

  const handleInstall = async (): Promise<void> => {
    setBusyAction('install')
    try {
      const next = await window.api.cli.installWsl()
      if (!mountedRef.current) {
        return
      }
      setStatus(next)
      setDialogOpen(false)
      toast.success(
        t(
          'auto.components.settings.WslCliRegistration.951536dda5',
          'Registered `{{value0}}` in WSL.',
          { value0: next.commandName }
        )
      )
    } catch (error) {
      if (mountedRef.current) {
        toast.error(
          error instanceof Error
            ? formatCliUserFacingDetail(error.message)
            : t(
                'auto.components.settings.WslCliRegistration.6f91ad1333',
                'Failed to register `{{value0}}` in WSL.',
                { value0: commandName }
              )
        )
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }

  const handleRemove = async (): Promise<void> => {
    setBusyAction('remove')
    try {
      const next = await window.api.cli.removeWsl()
      if (!mountedRef.current) {
        return
      }
      setStatus(next)
      setDialogOpen(false)
      toast.success(
        t(
          'auto.components.settings.WslCliRegistration.89c7414cf5',
          'Removed `{{value0}}` from WSL.',
          { value0: next.commandName }
        )
      )
    } catch (error) {
      if (mountedRef.current) {
        toast.error(
          error instanceof Error
            ? formatCliUserFacingDetail(error.message)
            : t(
                'auto.components.settings.WslCliRegistration.52d990420e',
                'Failed to remove `{{value0}}` from WSL.',
                { value0: commandName }
              )
        )
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }

  const checkingSentence = t(
    'auto.components.settings.WslCliRegistration.0307677bb9',
    'Checking WSL CLI registration...'
  )
  const wslShellCommandLabel = t(
    'auto.components.settings.WslCliRegistration.d9c6880dbd',
    'WSL shell command'
  )

  return (
    <>
      <div data-settings-row="" className="space-y-3 py-3">
        {/* The text beside its controls. A failed first check runs under the controls too, which keep
            their places unseen, so its words have the row's whole width. */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5">
          <Label className="col-start-1 row-start-1">{wslShellCommandLabel}</Label>
          <p className="col-start-1 row-start-2 text-xs text-muted-foreground">
            {statusFailed ? (
              // The first check failed. An unseen copy of the sentence it was checking with keeps the
              // lines the row had at every width; the failed line is drawn over it.
              <span aria-hidden className="invisible">
                {checkingSentence}
              </span>
            ) : loading ? (
              checkingSentence
            ) : (
              formatCliUserFacingDetail(status?.detail) ||
              t(
                'auto.components.settings.WslCliRegistration.7aa456a460',
                'Register `knotport-ide` in ~/.local/bin inside WSL.'
              )
            )}
          </p>
          {statusFailed ? (
            // Where its words don't fit even so, the title is cut short and Try again stays inside the page.
            <span className="col-span-2 col-start-1 row-start-2 min-w-0 self-start text-xs text-muted-foreground">
              <EmptyStateFailedLine
                title={t('emptyState.settings.cliStatusLoadFailed', 'Couldn’t load CLI status')}
                busy={loading}
                onRetry={() => void refreshStatus(true)}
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
                    onClick={() => void refreshStatus(true)}
                    disabled={loading || busyAction !== null}
                    aria-label={t(
                      'auto.components.settings.WslCliRegistration.ab6b022a5c',
                      'Refresh WSL CLI status'
                    )}
                  >
                    <RefreshCw className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {t('auto.components.settings.WslCliRegistration.9b6627522c', 'Refresh')}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <Switch
              aria-label={t(
                'auto.components.settings.WslCliRegistration.d9c6880dbd',
                'WSL shell command'
              )}
              checked={isEnabled}
              disabled={loading || !isSupported || busyAction !== null}
              onCheckedChange={() => setDialogOpen(true)}
              className="disabled:opacity-60"
            />
          </div>
        </div>

        {status?.commandPath ? (
          <p className="text-xs text-muted-foreground">
            {t('auto.components.settings.WslCliRegistration.554305956d', 'Command path:')}{' '}
            <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{status.commandPath}</code>
          </p>
        ) : null}

        {status?.state === 'stale' && status.currentTarget ? (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            {t(
              'auto.components.settings.WslCliRegistration.1dbb0377d9',
              'Existing launcher target:'
            )}{' '}
            <code>{status.currentTarget}</code>
          </p>
        ) : null}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {isEnabled
                ? t(
                    'auto.components.settings.WslCliRegistration.61ac55278e',
                    'Remove `{{value0}}` from WSL?',
                    { value0: commandName }
                  )
                : t(
                    'auto.components.settings.WslCliRegistration.e49688f67f',
                    'Register `{{value0}}` in WSL?',
                    { value0: commandName }
                  )}
            </DialogTitle>
            <DialogDescription>
              {isEnabled
                ? t(
                    'auto.components.settings.WslCliRegistration.d8216eb22e',
                    'This removes the WSL shell command. Knotport itself remains installed on Windows.'
                  )
                : t(
                    'auto.components.settings.WslCliRegistration.7ee4e52b99',
                    'Knotport will register {{value0}} so the command works from WSL terminals.',
                    { value0: status?.commandPath ?? commandName }
                  )}
            </DialogDescription>
          </DialogHeader>
          {status?.commandPath ? (
            <p className="text-xs text-muted-foreground">
              {t('auto.components.settings.WslCliRegistration.119fef6cd2', 'Target path:')}{' '}
              <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{status.commandPath}</code>
            </p>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDialogOpen(false)}
              disabled={busyAction !== null}
            >
              {t('auto.components.settings.WslCliRegistration.c6f6f89d7c', 'Cancel')}
            </Button>
            <Button
              onClick={() => void (isEnabled ? handleRemove() : handleInstall())}
              busy={busyAction !== null}
              busyLabel={
                isEnabled
                  ? t('auto.components.settings.WslCliRegistration.4598b18464', 'Removing...')
                  : t('auto.components.settings.WslCliRegistration.4c4a9178a3', 'Registering...')
              }
              disabled={!isSupported}
            >
              {isEnabled
                ? t('auto.components.settings.WslCliRegistration.f951f85196', 'Remove')
                : t('auto.components.settings.WslCliRegistration.290bfff3ab', 'Register')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
