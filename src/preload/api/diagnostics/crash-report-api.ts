import type {
  CrashReportBreadcrumbData,
  CrashReportCopyDiagnosticsArgs,
  CrashReportRecord,
  CrashReportSaveArgs,
  CrashReportSaveResult,
  ReactErrorBoundaryReportArgs,
  ReactErrorBoundaryReportResult
} from '../../../shared/crash-reporting/crash-reporting'
import type {
  FeedbackSubmitArgs,
  FeedbackSubmitResult
} from '../../../shared/feedback/feedback-submit-contract'
import type { RendererHeapStatistics } from '../../../shared/crash-reporting/renderer-heap-statistics'
import type { RendererProcessMemory } from '../../../shared/crash-reporting/renderer-process-memory'

export type CrashReportsApi = {
  getLatestPending: () => Promise<CrashReportRecord | null>
  getLatestReport: () => Promise<CrashReportRecord | null>
  dismiss: (args: { reportId: string }) => Promise<CrashReportRecord | null>
  recordRendererError: (
    args: ReactErrorBoundaryReportArgs
  ) => Promise<ReactErrorBoundaryReportResult>
  recordBreadcrumb: (args: { name: string; data?: CrashReportBreadcrumbData }) => void
  /** Writes the report under the logs folder and shows it in the file manager. */
  save: (args: CrashReportSaveArgs) => Promise<CrashReportSaveResult>
  copyLatestDiagnostics: (
    args?: CrashReportCopyDiagnosticsArgs
  ) => Promise<{ ok: true } | { ok: false; error: string }>
  readHeapStatistics: () => RendererHeapStatistics | null
  readProcessMemory?: () => Promise<RendererProcessMemory | null>
}

export type FeedbackApi = {
  submit: (args: FeedbackSubmitArgs) => Promise<FeedbackSubmitResult>
}
