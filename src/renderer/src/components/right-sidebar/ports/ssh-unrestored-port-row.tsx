import React, { useCallback, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/class-names'
import { useMountedRef } from '@/hooks/useMountedRef'
import type { UnrestoredPortForward } from '../../../../../shared/remote-runtime/ssh/ssh-types'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'

/** A saved forward that isn't open, e.g. its local port is taken; removable so it stops retrying. */
export function SshUnrestoredPortRow({
  targetId,
  forward
}: {
  targetId: string
  forward: UnrestoredPortForward
}): React.JSX.Element {
  const t = useTranslate()
  const [removing, setRemoving] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const mountedRef = useMountedRef()

  const handleRetry = useCallback(async () => {
    setRetrying(true)
    try {
      await window.api.ssh.addPortForward({
        targetId,
        localPort: forward.localPort,
        remoteHost: forward.remoteHost,
        remotePort: forward.remotePort,
        label: forward.label
      })
    } catch {
      toast.error(
        t('emptyState.rightSidebar.portForwardRetryFailed', 'Couldn’t restart this port forward.')
      )
    }
    if (mountedRef.current) {
      setRetrying(false)
    }
  }, [
    forward.label,
    forward.localPort,
    forward.remoteHost,
    forward.remotePort,
    mountedRef,
    t,
    targetId
  ])

  const handleRemove = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      if (event.detail > 0) {
        event.currentTarget.blur()
      }
      setRemoving(true)
      try {
        await window.api.ssh.removeSavedPortForward({
          targetId,
          localPort: forward.localPort,
          remoteHost: forward.remoteHost,
          remotePort: forward.remotePort
        })
      } catch {
        toast.error(
          t(
            'emptyState.rightSidebar.portForwardRemoveFailed',
            'Couldn’t remove this saved port forward.'
          )
        )
      }
      if (mountedRef.current) {
        setRemoving(false)
      }
    },
    [forward.localPort, forward.remoteHost, forward.remotePort, mountedRef, t, targetId]
  )

  return (
    <div
      className="group flex items-center gap-2 py-1 px-1 -mx-1 rounded hover:bg-accent/50 transition-colors"
      data-ssh-unrestored-forward=""
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          {forward.label && (
            <span className="text-xs font-medium text-muted-foreground truncate">
              {forward.label}
            </span>
          )}
          <span className="text-xs text-muted-foreground truncate">
            :{forward.localPort} → :{forward.remotePort}
          </span>
        </div>
        {forward.error ? (
          (() => {
            const failure = describeLoadFailure(
              forward.error,
              t('emptyState.rightSidebar.portForwardNoun', 'this forward'),
              t,
              {
                title: forward.stopped
                  ? t('emptyState.rightSidebar.portForwardStopped', 'This forward stopped')
                  : t('emptyState.rightSidebar.portForwardFailed', 'Couldn’t start this forward'),
                preserveTitle: true
              }
            )
            return (
              <EmptyState
                size="row"
                kind={failure.kind}
                title={failure.title}
                details={failure.details}
                primaryAction={{
                  retry: true,
                  busy: retrying,
                  onClick: () => void handleRetry()
                }}
              />
            )
          })()
        ) : (
          <div className="text-[11px] truncate text-muted-foreground/70">
            {t(
              'auto.components.right.sidebar.ssh.unrestored.port.row.4c119f5e2a',
              'Not started yet'
            )}
          </div>
        )}
      </div>
      <button
        type="button"
        className={cn(
          'p-1 rounded hover:bg-accent transition-colors text-muted-foreground hover:text-foreground',
          removing && 'opacity-50'
        )}
        onClick={(event) => void handleRemove(event)}
        disabled={removing}
        aria-label={t('auto.components.right.sidebar.PortsPanel.e740075063', 'Remove')}
        title={t('auto.components.right.sidebar.PortsPanel.e740075063', 'Remove')}
      >
        <Trash2 size={13} />
      </button>
    </div>
  )
}
