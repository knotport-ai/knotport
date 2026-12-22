import type { HubDoctorCheck } from '../../shared/mcp-hub/hub-client-views'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'

export const MCP_DOCTOR_HANDLERS: Record<string, CommandHandler> = {
  'mcp doctor': async ({ client, flags, json }) => {
    const named = getOptionalStringFlag(flags, 'client')
    const response = await client.call<{ checks: HubDoctorCheck[] }>(
      'mcpHub.doctor',
      named ? { client: named } : {}
    )
    printResult(response, json, ({ checks }) =>
      checks
        .map(
          ({ ok, about, detail }) => `${ok ? 'ok' : 'fix'}\t${about}${detail ? `: ${detail}` : ''}`
        )
        .join('\n')
    )
    if (response.result.checks.some(({ ok }) => !ok)) {
      process.exitCode = 1
    }
  }
}
