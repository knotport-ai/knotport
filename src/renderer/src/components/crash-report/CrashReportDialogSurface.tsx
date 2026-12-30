import { useDeferredValue, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogDisclosure } from '@/components/ui/dialog-parts'
import { useMountedRef } from '@/hooks/useMountedRef'
import {
  formatCrashReportText,
  MAX_USER_NOTES_LENGTH,
  type CrashReportRecord
} from '../../../../shared/crash-reporting/crash-reporting'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { getRevealInFileManagerLabel } from '@/lib/files/os-open/reveal-in-file-manager'
import { useCrashReportCopy } from './use-crash-report-copy'
import {
  formatSummary,
  getDialogTitle,
  getDialogDescription,
  getNotesPlaceholder
} from './crash-report-dialog-copy'

type CrashReportDialogSurfaceProps = {
  open: boolean
  report: CrashReportRecord | null
  loading: boolean
  onOpenChange: (open: boolean) => void
  onReportChange: (report: CrashReportRecord | null) => void
}

export function CrashReportDialogSurface({
  open,
  report,
  loading,
  onOpenChange,
  onReportChange
}: CrashReportDialogSurfaceProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const mountedRef = useMountedRef()
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const deferredNotes = useDeferredValue(notes)
  const diagnosticText = useMemo(
    // Defer full-payload redaction/truncation so notes typing stays responsive.
    () => (report ? formatCrashReportText(report, deferredNotes) : ''),
    [deferredNotes, report]
  )
  const copyCrashReportDetails = useCrashReportCopy(report, notes)
  const isFreezeReport = report?.reason === 'main-thread-hang'

  const dismissReportIfNeeded = async (): Promise<void> => {
    if (report?.status === 'pending') {
      await window.api.crashReports.dismiss({ reportId: report.id })
      if (mountedRef.current) {
        onReportChange({ ...report, status: 'dismissed' })
      }
    }
  }

  const handleSave = async (): Promise<void> => {
    setSaving(true)
    try {
      const result = await window.api.crashReports.save({
        ...(report ? { reportId: report.id } : {}),
        notes
      })
      if (!result.ok) {
        toast.error(t('crashReport.saveFailed', 'Couldn’t save the report.'), {
          description: result.error
        })
        return
      }
      if (mountedRef.current && result.report) {
        onReportChange(result.report)
      }
    } catch (error) {
      console.error('Failed to save crash report:', error)
      toast.error(t('crashReport.saveFailed', 'Couldn’t save the report.'))
    } finally {
      if (mountedRef.current) {
        setSaving(false)
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          void dismissReportIfNeeded().finally(() => {
            if (mountedRef.current) {
              onOpenChange(false)
            }
          })
          return
        }
        onOpenChange(true)
      }}
    >
      <DialogContent steadyTop size="form" busy={saving}>
        <DialogHeader>
          <DialogTitle>{getDialogTitle(report, t)}</DialogTitle>
          <DialogDescription>{getDialogDescription(t)}</DialogDescription>
        </DialogHeader>

        {report ? null : (
          <p className="text-[13px] text-muted-foreground">
            {loading
              ? t(
                  'auto.components.crash.report.CrashReportDialog.765591798d',
                  'Checking for crash reports...'
                )
              : t(
                  'crashReport.noAutomaticReport',
                  'No automatic crash report was captured. You can still save or copy your notes.'
                )}
          </p>
        )}
        <div className="grid gap-1">
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={3}
            // Keep the UI and formatter on the same input budget.
            maxLength={MAX_USER_NOTES_LENGTH}
            aria-label={getNotesPlaceholder(report, t)}
            placeholder={getNotesPlaceholder(report, t)}
            className="min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-[13px] outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          />
          {/* Why only near the limit: the count matters once typing can be cut off. */}
          {notes.length > MAX_USER_NOTES_LENGTH * 0.8 ? (
            <div
              aria-hidden="true"
              className="text-right text-xs tabular-nums text-muted-foreground"
            >
              {notes.length.toLocaleString(intlLocale)} /{' '}
              {MAX_USER_NOTES_LENGTH.toLocaleString(intlLocale)}
            </div>
          ) : null}
        </div>
        {report ? (
          <DialogDisclosure label={t('crashReport.details', 'Details')} variant="code">
            <div className="text-foreground">{formatSummary(report, t)}</div>
            <div>
              {new Date(
                isFreezeReport && typeof report.details.detectedAt === 'string'
                  ? report.details.detectedAt
                  : report.createdAt
              ).toLocaleString(intlLocale)}{' '}
              · {report.platform} {report.arch} ·{' '}
              {t('auto.components.crash.report.CrashReportDialog.835037edc9', 'Knotport')}{' '}
              {report.appVersion}
            </div>
            <pre className="mt-1.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {diagnosticText}
            </pre>
          </DialogDisclosure>
        ) : null}

        <DialogFooter
          start={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void copyCrashReportDetails()}
              disabled={loading}
            >
              {t('crashReport.copyDetails', 'Copy details')}
            </Button>
          }
        >
          <DialogCancel>{t('crashReport.close', 'Close')}</DialogCancel>
          <Button type="button" size="sm" onClick={handleSave} disabled={loading || saving}>
            {getRevealInFileManagerLabel(t)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
