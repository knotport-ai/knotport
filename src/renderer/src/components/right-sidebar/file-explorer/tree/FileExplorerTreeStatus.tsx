import React from 'react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import { openWslHostsSetting } from '../../../../runtime/hosts/wsl/use-wsl-hosts-enabled'
import {
  getWslHostsTurnedOffLabel,
  getWslHostsTurnOnLabel
} from '../../../sidebar/host-admission/wsl/wsl-host-row-status'
import type { WslHostReadOutage } from '../../../wsl-host-stopped/use-stopped-wsl-host'
import { WslHostStoppedNotice } from '../../../wsl-host-stopped/WslHostStoppedNotice'

type FileExplorerTreeStatusProps = {
  isLoading: boolean
  error: string | null
  isEmpty: boolean
  scopedToFolder?: boolean
  emptyMessage?: string
  /** The workspace's WSL host is turned off: offer the switch instead of a read error. */
  wslHostsTurnedOff?: boolean
  /** The workspace's WSL host is stopped or still connecting: its notice instead of a read error. */
  stoppedWslHost?: WslHostReadOutage | null
  onWslHostStarted?: () => void
  onRetry?: () => void
}

/** Treats even an empty error message as a failed read, keeping unreadable directories distinct from empty ones. */
export function FileExplorerTreeStatus({
  isLoading,
  error,
  isEmpty,
  emptyMessage,
  scopedToFolder = false,
  wslHostsTurnedOff = false,
  stoppedWslHost = null,
  onWslHostStarted,
  onRetry
}: FileExplorerTreeStatusProps): React.JSX.Element | null {
  const t = useTranslate()
  if (isLoading) {
    return (
      <div
        role="status"
        aria-label={t('emptyState.rightSidebar.loadingFiles', 'Loading files')}
        className="space-y-2 px-3 py-3"
      >
        <Skeleton className="h-4 w-3/4 rounded" />
        <Skeleton className="h-4 w-2/3 rounded" />
        <Skeleton className="h-4 w-4/5 rounded" />
        <Skeleton className="h-4 w-1/2 rounded" />
      </div>
    )
  }

  if (error !== null && wslHostsTurnedOff) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-[11px] text-muted-foreground"
        data-file-explorer-wsl-hosts-turned-off=""
      >
        <span>{getWslHostsTurnedOffLabel(t)}</span>
        <Button size="xs" onClick={openWslHostsSetting}>
          {getWslHostsTurnOnLabel(t)}
        </Button>
      </div>
    )
  }

  if (error !== null && stoppedWslHost) {
    return (
      <WslHostStoppedNotice
        environmentId={stoppedWslHost.environmentId}
        distro={stoppedWslHost.distro}
        connecting={stoppedWslHost.connecting}
        className="h-full text-[11px]"
        onStarted={onWslHostStarted}
      />
    )
  }

  if (error !== null) {
    const failure = describeLoadFailure(error, t('emptyState.rightSidebar.filesNoun', 'files'), t, {
      title: t('emptyState.rightSidebar.filesLoadFailed', 'Couldn’t load files'),
      genericDescription: t('emptyState.nothingLost', 'Nothing was lost.')
    })
    return (
      <EmptyState
        size="page"
        kind={failure.kind}
        title={failure.title}
        description={failure.description}
        details={failure.details}
        secondaryAction={onRetry ? { retry: true, onClick: onRetry } : undefined}
      />
    )
  }

  if (isEmpty) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-[11px] text-muted-foreground">
        {emptyMessage ??
          (scopedToFolder
            ? t('fileExplorer.root.emptyFolder', 'No files in this folder')
            : t(
                'auto.components.right.sidebar.FileExplorerTreeStatus.ce03835e1f',
                'No files in this workspace'
              ))}
      </div>
    )
  }

  return null
}
