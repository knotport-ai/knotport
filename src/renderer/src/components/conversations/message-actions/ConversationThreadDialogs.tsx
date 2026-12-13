import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'

export function DeleteThreadConfirmDialog({
  open,
  threadTitle,
  onOpenChange,
  onConfirm
}: {
  open: boolean
  threadTitle: string
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm" data-delete-thread-dialog="">
        <DialogHeader>
          <DialogTitle>{t('bots.groups.deleteThreadTitle', 'Delete thread?')}</DialogTitle>
          <DialogDescription>
            {t(
              'bots.groups.deleteThreadDescription',
              'Remove "{{title}}" from this conversation and return to the main room.',
              { title: threadTitle }
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogCancel size="sm" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </DialogCancel>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            data-confirm-delete-thread=""
            onClick={() => {
              onConfirm()
              onOpenChange(false)
            }}
          >
            {t('bots.groups.deleteThreadMenu', 'Delete thread')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
