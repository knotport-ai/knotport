import type { EphemeralVmRuntimeRecord } from '../../../../../../shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtimes'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'

type EphemeralVmCleanupStopDialogProps = {
  runtime: EphemeralVmRuntimeRecord | null
  isStopping: boolean
  /** Whether the cleanup is still running can't be told right now. */
  disabled: boolean
  onCancel: () => void
  onConfirm: () => void
}

export function EphemeralVmCleanupStopDialog({
  runtime,
  isStopping,
  disabled,
  onCancel,
  onConfirm
}: EphemeralVmCleanupStopDialogProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog
      open={runtime !== null}
      onOpenChange={(open) => {
        if (!open && !isStopping) {
          onCancel()
        }
      }}
    >
      <DialogContent className="max-w-md" showCloseButton={!isStopping}>
        <DialogHeader>
          <DialogTitle className="text-sm">
            {t('auto.components.settings.EphemeralVmCleanupStopDialog.title', 'Stop cleanup?')}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {t(
              'auto.components.settings.EphemeralVmCleanupStopDialog.description',
              'The VM may remain running and incur charges. You can retry cleanup later.'
            )}
          </DialogDescription>
        </DialogHeader>
        {runtime ? (
          <div className="rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
            <div className="truncate">{runtime.workspaceName || runtime.recipeId}</div>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={isStopping}>
            {t('auto.components.settings.EphemeralVmCleanupStopDialog.cancel', 'Keep cleaning')}
          </Button>
          <Button
            onClick={onConfirm}
            disabled={disabled}
            busy={isStopping}
            busyLabel={t(
              'auto.components.settings.EphemeralVmCleanupStopDialog.stopping',
              'Stopping…'
            )}
          >
            {t('auto.components.settings.EphemeralVmCleanupStopDialog.confirm', 'Stop cleanup')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
