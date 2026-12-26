import { useEffect, useState, type ReactNode, type Ref } from 'react'
import { AlertCircle } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { ErrorDetailsBlock } from '@/components/ui/ErrorDetailsBlock'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'

type AgentCommandFailedDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: ReactNode
  /** The published failure message, shown when no full output is available. */
  error: string
  /** Full CLI output still held in memory; null falls back to `error`. Keep it stable. */
  readFullOutput?: () => Promise<string | null>
  action?: ReactNode
  /** False drops the footer Close button; × and Esc still close. */
  showFooterClose?: boolean
  /** A retry's one-line reason: replaces the body line and hides the error details. */
  reason?: string | null
  /** Neutral drops the red alert treatment when nothing failed (a kept name). */
  tone?: 'error' | 'neutral'
  /** When the latest retry finished; stamps the label so identical errors still read as new. */
  detailsFinishedAt?: number | null
  /** Empties the live region while an attempt runs, so an identical result is announced again. */
  announcementPaused?: boolean
  /** Lets an action that moves elsewhere (Settings) keep focus from returning to the trigger. */
  onCloseAutoFocus?: (event: Event) => void
  /** The dialog's own content element, so a caller can tell its focus apart from another modal's. */
  contentRef?: Ref<HTMLDivElement>
}

/** A failed agent command: what ran, its output with Copy, and the caller's next step. */
export function AgentCommandFailedDialog({
  open,
  onOpenChange,
  title,
  description,
  error,
  readFullOutput,
  action,
  showFooterClose = true,
  reason = null,
  tone = 'error',
  detailsFinishedAt = null,
  announcementPaused = false,
  onCloseAutoFocus,
  contentRef
}: AgentCommandFailedDialogProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [fullOutput, setFullOutput] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !readFullOutput) {
      return
    }
    let stale = false
    setFullOutput(null)
    readFullOutput()
      .then((output) => {
        if (!stale) {
          setFullOutput(output)
        }
      })
      .catch(() => {
        if (!stale) {
          setFullOutput(null)
        }
      })
    return () => {
      stale = true
    }
  }, [error, open, readFullOutput])

  const detailText = fullOutput ?? error
  const detailsLabel =
    detailsFinishedAt === null
      ? t('auto.components.sidebar.AutoRenameFailedDialog.74fc00776f', 'Error details')
      : t(
          'auto.components.sidebar.AutoRenameFailedDialog.errorDetailsAt',
          'Error details · {{time}}',
          {
            time: uiDateTimeFormat({ hour: 'numeric', minute: '2-digit' }, intlLocale).format(
              detailsFinishedAt
            )
          }
        )
  // Announce the reason, or the label and first error line; never the full output.
  const announcement =
    detailsFinishedAt === null || announcementPaused
      ? ''
      : (reason ?? `${detailsLabel}. ${error.split('\n')[0] ?? ''}`)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent ref={contentRef} className="sm:max-w-xl" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>
            <span className={cn('flex items-center gap-2', tone === 'error' && 'text-destructive')}>
              {tone === 'error' ? <AlertCircle className="size-4 shrink-0" /> : null}
              {title}
            </span>
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{reason ?? description}</p>
        <span className="sr-only" aria-live="polite">
          {announcement}
        </span>
        {/* Cap and wrap literal CLI output; min-w-0 prevents unbroken tokens widening the grid. */}
        {reason === null ? (
          <ErrorDetailsBlock label={detailsLabel} detailText={detailText} surface="raised" />
        ) : null}
        {/* One right-aligned row that wraps as a unit; the default stacks full-width buttons when narrow.
            No buttons, no footer: an empty one leaves a dead band under the content. */}
        {showFooterClose || action ? (
          <DialogFooter className="flex-row flex-wrap justify-end">
            {showFooterClose ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                {t('auto.components.sidebar.AutoRenameFailedDialog.aed1623b1e', 'Close')}
              </Button>
            ) : null}
            {action}
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
