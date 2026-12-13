import os from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, shell } from 'electron'
import {
  type CrashReportSaveArgs,
  type CrashReportSaveResult,
  formatCrashReportText,
  formatUncapturedCrashReportText
} from '../../../shared/crash-reporting/crash-reporting'
import type { CrashReportStore } from '../../crash-reporting/reports/crash-report-store'
import { getLogsDirectory } from '../../observability/logs-directory'
import { getRequestedCrashReport } from './crash-reporting-sendable-reports'

export function buildUncapturedCrashReportText(notes: string | undefined): string {
  return formatUncapturedCrashReportText(
    {
      createdAt: new Date().toISOString(),
      appVersion: app.getVersion(),
      platform: os.platform(),
      osRelease: os.release(),
      arch: os.arch(),
      electronVersion: process.versions.electron ?? 'unknown',
      chromeVersion: process.versions.chrome ?? 'unknown'
    },
    notes
  )
}

export function crashReportFileName(savedAt: Date, reportId: string | null): string {
  const stamp = savedAt.toISOString().replace(/[:.]/g, '-')
  const id = reportId?.replace(/[^A-Za-z0-9-]/g, '').slice(0, 64)
  return `crash-report-${stamp}${id ? `-${id}` : ''}.txt`
}

/** Knotport has no report server: keep the report under the logs folder and show it in the file manager. */
export async function saveCrashReportLocally(
  store: CrashReportStore,
  args: CrashReportSaveArgs
): Promise<CrashReportSaveResult> {
  const report = await getRequestedCrashReport(store, args)
  const text = report
    ? formatCrashReportText(report, args.notes)
    : buildUncapturedCrashReportText(args.notes)
  const directory = join(getLogsDirectory(), 'crash-reports')
  const filePath = join(directory, crashReportFileName(new Date(), report?.id ?? null))
  try {
    await mkdir(directory, { recursive: true })
    await writeFile(filePath, text, { encoding: 'utf8', mode: 0o600 })
  } catch (error) {
    console.error('[crash-reporting] Failed to save crash report:', error)
    return { ok: false, error: 'The crash report could not be saved.' }
  }
  shell.showItemInFolder(filePath)
  const handled = report?.status === 'pending' ? await store.dismiss(report.id) : report
  return { ok: true, filePath, report: handled }
}
