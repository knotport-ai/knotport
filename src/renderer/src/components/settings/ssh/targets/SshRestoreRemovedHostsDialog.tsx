import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../../ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'

type RemovedAliases =
  | { status: 'loading' }
  | { status: 'ready'; aliases: string[] }
  | { status: 'unavailable' }

export function SshRestoreRemovedHostsDialog({
  open,
  busy,
  onOpenChange,
  onConfirm
}: {
  open: boolean
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [removed, setRemoved] = useState<RemovedAliases>({ status: 'loading' })

  useEffect(() => {
    if (!open) {
      return
    }
    let cancelled = false
    // External restore closes this dialog; reset so reopening cannot show the old list.
    setRemoved({ status: 'loading' })
    window.api.ssh
      .listConfigHosts({ refresh: true })
      .then((result) => {
        if (!cancelled) {
          const aliases = result.hosts.filter((host) => host.previouslyRemoved)
          setRemoved({ status: 'ready', aliases: aliases.map((host) => host.alias) })
        }
      })
      // The list informs confirmation; unreadability must not block restore.
      .catch(() => !cancelled && setRemoved({ status: 'unavailable' }))
    return () => {
      cancelled = true
    }
  }, [open])

  const aliases = removed.status === 'ready' ? removed.aliases : []
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) {
          return
        }
        if (!next) {
          setRemoved({ status: 'loading' })
        }
        onOpenChange(next)
      }}
    >
      <DialogContent steadyTop className="max-w-sm sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            {t('auto.components.settings.SshRestoreRemovedHosts.title', 'Restore removed hosts?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'auto.components.settings.SshRestoreRemovedHosts.description',
              'Hosts from ~/.ssh/config that you removed in Knotport come back in Settings and in every host picker.'
            )}
          </DialogDescription>
        </DialogHeader>
        {removed.status === 'unavailable' ? (
          <EmptyState
            size="row"
            kind="failed"
            title={t('emptyState.settings.removedHostsLoadFailed', 'Couldn’t load removed hosts')}
            className="px-0"
          />
        ) : (
          <div className="scrollbar-sleek max-h-32 overflow-y-auto rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
            {removed.status === 'loading' ? (
              <Skeleton
                className="h-3.5 w-40"
                aria-label={t('emptyState.settings.loadingRemovedHosts', 'Loading removed hosts')}
              />
            ) : aliases.length > 0 ? (
              <span className="break-all">{aliases.join(', ')}</span>
            ) : (
              t(
                'auto.components.settings.SshRestoreRemovedHosts.none',
                'No removed hosts from ~/.ssh/config.'
              )
            )}
          </div>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              setRemoved({ status: 'loading' })
              onOpenChange(false)
            }}
            disabled={busy}
          >
            {t('auto.components.settings.SshDestructiveActionDialog.895b216267', 'Cancel')}
          </Button>
          <Button
            onClick={() => void onConfirm()}
            busy={busy}
            disabled={
              removed.status === 'loading' || (removed.status === 'ready' && aliases.length === 0)
            }
            className="gap-1.5"
          >
            {t('auto.components.settings.SshRestoreRemovedHosts.confirm', 'Restore')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
