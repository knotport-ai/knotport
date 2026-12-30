import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import { useState } from 'react'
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
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export type ReportMessageTarget = {
  messageId: string
  authorName: string
  snippet: string
}

const REPORT_REASONS = ['spam', 'harassment', 'inappropriate', 'other'] as const
type ReportReason = (typeof REPORT_REASONS)[number]

export function ReportMessageDialog({
  target,
  onOpenChange,
  onSubmit
}: {
  target: ReportMessageTarget | null
  onOpenChange: (open: boolean) => void
  onSubmit: (payload: { messageId: string; reason: ReportReason; note: string }) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [reason, setReason] = useState<ReportReason>('spam')
  const [note, setNote] = useState('')

  const reasonLabel = (value: ReportReason): string => {
    switch (value) {
      case 'spam':
        return t('conversations.reportDialog.reasonSpam', 'Spam')
      case 'harassment':
        return t('conversations.reportDialog.reasonHarassment', 'Harassment')
      case 'inappropriate':
        return t('conversations.reportDialog.reasonInappropriate', 'Inappropriate content')
      case 'other':
        return t('conversations.reportDialog.reasonOther', 'Other')
    }
  }

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setNote('')
          setReason('spam')
        }
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent className="sm:max-w-sm" data-report-message-dialog="">
        <DialogHeader>
          <DialogTitle>{t('conversations.reportDialog.title', 'Report message')}</DialogTitle>
          <DialogDescription>
            {t(
              'conversations.reportDialog.description',
              'Choose a reason for reporting this message from {{author}}.',
              { author: target?.authorName || t('bots.groups.someone', 'Someone') }
            )}
          </DialogDescription>
        </DialogHeader>
        {target ? (
          <div className="flex flex-col gap-3 py-1">
            <div className="rounded-lg border border-border/60 bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
              <div className="line-clamp-2 break-words">{target.snippet}</div>
            </div>
            <div className="flex flex-wrap gap-1.5" role="radiogroup">
              {REPORT_REASONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={reason === option}
                  data-report-reason={option}
                  onClick={() => setReason(option)}
                  className={cn(
                    'cursor-pointer rounded-md border px-2 py-1 text-xs transition-colors',
                    reason === option
                      ? 'border-primary bg-primary/10 font-medium text-foreground'
                      : 'border-border/70 bg-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                  )}
                >
                  <WeightStableLabel weight={500}>{reasonLabel(option)}</WeightStableLabel>
                </button>
              ))}
            </div>
            <Input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t('conversations.reportDialog.notePlaceholder', 'Optional details…')}
              className="h-8"
            />
          </div>
        ) : null}
        <DialogFooter>
          <DialogCancel size="sm" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </DialogCancel>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            data-confirm-report-message=""
            onClick={() => {
              if (!target) {
                return
              }
              onSubmit({ messageId: target.messageId, reason, note: note.trim() })
              onOpenChange(false)
            }}
          >
            {t('conversations.messageMenu.report', 'Report')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
