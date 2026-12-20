// `knotport friction report|list`: local-only unattended harness friction reporting and listing.

import {
  FRICTION_LIST_MAX_LIMIT,
  decodeFrictionCursor,
  formatInvalidFrictionSinceMessage,
  normalizeFrictionKind,
  normalizeFrictionSeverity,
  parseFrictionSince,
  type FrictionListResult,
  type FrictionReportRecord,
  type FrictionReportResult
} from '../../shared/harness/friction-report'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'

// A report is accepted first and classified later: a missing or odd label or severity never fails it.
function lenientStringFlag(flags: Map<string, string | boolean>, name: string): string | undefined {
  const value = flags.get(name)
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function parseOptionalLimit(flags: Map<string, string | boolean>): number | undefined {
  const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
  if (limit !== undefined && limit > FRICTION_LIST_MAX_LIMIT) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--limit must be at most ${FRICTION_LIST_MAX_LIMIT}`
    )
  }
  return limit
}

function parseOptionalSince(flags: Map<string, string | boolean>): string | undefined {
  const raw = getOptionalStringFlag(flags, 'since')
  if (raw === undefined) {
    return undefined
  }
  const parsed = parseFrictionSince(raw)
  if (parsed === null) {
    throw new RuntimeClientError('invalid_argument', formatInvalidFrictionSinceMessage(raw))
  }
  return parsed
}

function formatMetadataTags(report: FrictionReportRecord): string {
  const parts: string[] = []
  if (report.task_id) {
    parts.push(`task=${report.task_id}`)
  }
  if (report.dispatch_id) {
    parts.push(`dispatch=${report.dispatch_id}`)
  }
  if (report.agent) {
    parts.push(`agent=${report.agent}`)
  }
  if (report.harness_profile) {
    parts.push(`profile=${report.harness_profile}`)
  }
  return parts.length > 0 ? ` (${parts.join(', ')})` : ''
}

function formatKind(report: FrictionReportRecord): string {
  return report.kindRaw ? `${report.kind} (${report.kindRaw})` : report.kind
}

function formatReportResult(result: FrictionReportResult): string {
  const { report } = result
  return [
    `Recorded friction report ${report.id}`,
    `Kind: ${formatKind(report)}`,
    ...(report.severity ? [`Severity: ${report.severity}`] : []),
    ...(report.where_ref ? [`Where: ${report.where_ref}`] : []),
    `Note: ${report.note}`,
    ...(report.task_id ? [`Task: ${report.task_id}`] : []),
    ...(report.dispatch_id ? [`Dispatch: ${report.dispatch_id}`] : []),
    ...(report.agent ? [`Agent: ${report.agent}`] : []),
    ...(report.harness_profile ? [`Harness profile: ${report.harness_profile}`] : [])
  ].join('\n')
}

function formatListResult(result: FrictionListResult): string {
  if (result.reports.length === 0) {
    return 'No friction reports found.'
  }
  const lines = result.reports.map((report) => {
    const severity = report.severity ? ` ${report.severity}` : ''
    const where = report.where_ref ? `  ${report.where_ref}` : ''
    return `${report.created_at}  [${formatKind(report)}]${severity}${where}${formatMetadataTags(report)}\n  ${report.note}`
  })
  if (result.hasMore && result.nextCursor) {
    lines.push(`More results available. Next page: --cursor "${result.nextCursor}"`)
  }
  return lines.join('\n')
}

export const FRICTION_HANDLERS: Record<string, CommandHandler> = {
  'friction report': async ({ flags, client, json }) => {
    const { kind, kindRaw } = normalizeFrictionKind(lenientStringFlag(flags, 'kind'))
    const severity = normalizeFrictionSeverity(lenientStringFlag(flags, 'severity'))
    const where = lenientStringFlag(flags, 'where')
    const note = getRequiredStringFlag(flags, 'note').trim()
    if (note.length === 0) {
      throw new RuntimeClientError('invalid_argument', 'Missing required --note')
    }
    const taskId = getOptionalStringFlag(flags, 'task-id')
    const dispatchId = getOptionalStringFlag(flags, 'dispatch-id')
    const agent = getOptionalStringFlag(flags, 'agent')
    const harnessProfile = getOptionalStringFlag(flags, 'harness-profile')

    const result = await client.call<FrictionReportResult>('friction.report', {
      // The canonical kind alone still records the category on an older host.
      kind,
      ...(kindRaw !== null ? { kindRaw } : {}),
      ...(severity !== null ? { severity } : {}),
      ...(where !== undefined ? { where } : {}),
      note,
      ...(taskId !== undefined ? { taskId } : {}),
      ...(dispatchId !== undefined ? { dispatchId } : {}),
      ...(agent !== undefined ? { agent } : {}),
      ...(harnessProfile !== undefined ? { harnessProfile } : {})
    })
    printResult(result, json, formatReportResult)
  },

  'friction list': async ({ flags, client, json }) => {
    const since = parseOptionalSince(flags)
    const kind = lenientStringFlag(flags, 'kind')
    const limit = parseOptionalLimit(flags)
    const cursor = getOptionalStringFlag(flags, 'cursor')
    if (cursor !== undefined && decodeFrictionCursor(cursor) === null) {
      throw new RuntimeClientError('invalid_argument', `Invalid --cursor "${cursor}".`)
    }

    const result = await client.call<FrictionListResult>('friction.list', {
      ...(since !== undefined ? { since } : {}),
      ...(kind !== undefined ? { kind } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(cursor !== undefined ? { cursor } : {})
    })
    printResult(result, json, formatListResult)
  }
}
