import { getStringFlag, type ParsedArgs } from '../cli-args.js'
import { NetworkClient } from '../client.js'
import { loadAuth } from '../config.js'
import { ABUSE_REPORT_REASONS, type AbuseReportReason } from '../types.js'
import type { CommandContext } from './context.js'

export async function runReportCommand(args: ParsedArgs, ctx: CommandContext): Promise<number> {
  const resourceId = args.positionals[0]
  const rawReason = getStringFlag(args.flags, 'reason')
  const details = getStringFlag(args.flags, 'details')

  if (!resourceId || !rawReason) {
    ctx.stderr(
      `Usage: knotport-network report <resource-id> --reason <${ABUSE_REPORT_REASONS.join('|')}> [--details "<text>"]`
    )
    return 2
  }

  const reason = rawReason.toLowerCase()
  if (!(ABUSE_REPORT_REASONS as readonly string[]).includes(reason)) {
    ctx.stderr(
      `Invalid --reason "${rawReason}". Allowed values: ${ABUSE_REPORT_REASONS.join(', ')}`
    )
    return 2
  }

  const auth = loadAuth(ctx.serverUrl, ctx.configOptions)
  if (!auth) {
    ctx.stderr('Authentication required. Run `knotport-network login` first.')
    return 1
  }

  const client = new NetworkClient({
    serverUrl: auth.serverUrl,
    token: auth.token,
    fetchImpl: ctx.fetchImpl
  })

  const report = await client.reportResource({
    resource_id: resourceId,
    reason: reason as AbuseReportReason,
    details
  })

  if (ctx.json) {
    ctx.stdout(JSON.stringify(report))
  } else {
    ctx.stdout(
      `Submitted abuse report ${report.report_id} for ${report.resource_id} (reason=${report.reason}, status=${report.status}).`
    )
  }
  return 0
}
