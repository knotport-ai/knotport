// @protected-copy: drawn inside the security-surface GitHub setup dialog
import React, { useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { EmptyStateRetryIcon } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { refreshBotGitHub } from '@/lib/bot-github-state'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { GitHubFinishInBrowser, type useGitHubInstallTrip } from './github-install-trip'

export function GitHubInstallStepBody({
  hostId,
  installUrl,
  requested,
  awaiting,
  trip,
  cancelButton
}: {
  hostId: ExecutionHostId
  installUrl: string
  requested: boolean
  awaiting: boolean
  trip: ReturnType<typeof useGitHubInstallTrip>
  cancelButton: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [checkingInstall, setCheckingInstall] = useState(false)

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {requested
          ? t(
              'bots.github.connect.requested',
              'An owner of the organization has been asked to approve the Knotport app.'
            )
          : t(
              'bots.github.connect.notInstalled',
              'The Knotport app is not on any of your repositories yet.'
            )}
      </p>
      {trip.inSystemBrowser ? (
        <GitHubFinishInBrowser trip={trip} url={installUrl} />
      ) : awaiting ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          {t(
            'bots.github.setup.installing',
            'Waiting for the install, or for an owner of the organization to approve…'
          )}
        </p>
      ) : null}
      <DialogFooter>
        {cancelButton}
        {!trip.inSystemBrowser ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={checkingInstall}
            aria-busy={checkingInstall || undefined}
            onClick={() => {
              setCheckingInstall(true)
              void refreshBotGitHub(hostId).finally(() => setCheckingInstall(false))
            }}
          >
            <EmptyStateRetryIcon busy={checkingInstall} />
            <span>{t('bots.github.setup.checkAgain', 'Check again')}</span>
          </Button>
        ) : null}
        <Button
          variant={requested ? 'outline' : 'default'}
          onClick={() => trip.open(installUrl, [])}
        >
          {t('bots.github.setup.installApp', 'Install app')}
          <ExternalLink />
        </Button>
      </DialogFooter>
    </div>
  )
}
