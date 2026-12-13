import {
  isReactErrorBoundaryReport,
  type CrashReportRecord
} from '../../../../shared/crash-reporting/crash-reporting'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export function formatSummary(report: CrashReportRecord, t: Translate = translate): string {
  if (report.reason === 'main-thread-hang') {
    return t('crashReport.freeze.summary', 'Knotport stopped responding')
  }
  if (isReactErrorBoundaryReport(report)) {
    const surface = typeof report.details.surface === 'string' ? report.details.surface : null
    return surface
      ? t(
          'auto.components.crash.report.CrashReportDialogSurface.renderErrorIn',
          'React render error in {{surface}}',
          { surface }
        )
      : t('auto.components.crash.report.CrashReportDialogSurface.renderError', 'React render error')
  }
  return `${report.processType} ${report.reason}${
    report.exitCode === null ? '' : ` (exit ${report.exitCode})`
  }`
}

export function getDialogTitle(report: CrashReportRecord | null, t: Translate = translate): string {
  if (report?.reason === 'main-thread-hang') {
    return t('crashReport.freeze.title', 'Report a freeze')
  }
  if (!report) {
    return t('auto.components.crash.report.CrashReportDialogSurface.reportTitle', 'Report a crash')
  }
  return report && isReactErrorBoundaryReport(report)
    ? t(
        'auto.components.crash.report.CrashReportDialogSurface.uiErrorTitle',
        'Knotport hit a recoverable UI error'
      )
    : t(
        'auto.components.crash.report.CrashReportDialogSurface.closedTitle',
        'Knotport closed unexpectedly'
      )
}

/** Knotport has no report server, so every report stays on this computer until the user shares it. */
export function getDialogDescription(t: Translate = translate): string {
  return t(
    'crashReport.localDescription',
    'This report stays on your computer. Save or copy it to share it yourself.'
  )
}

export function getNotesPlaceholder(
  report: CrashReportRecord | null,
  t: Translate = translate
): string {
  if (report?.reason === 'main-thread-hang') {
    return t('crashReport.freeze.notes', 'Optional: what were you doing before Knotport froze?')
  }
  if (!report) {
    return t(
      'auto.components.crash.report.CrashReportDialogSurface.reportNotesPlaceholder',
      'Optional: what happened?'
    )
  }
  return report && isReactErrorBoundaryReport(report)
    ? t(
        'auto.components.crash.report.CrashReportDialogSurface.uiErrorNotesPlaceholder',
        'Optional: what were you doing before this UI error?'
      )
    : t(
        'components.crash.report.CrashReportDialogSurface.closedNotesQuestion',
        'What were you doing? (optional)'
      )
}
