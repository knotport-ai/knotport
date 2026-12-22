// Every sentence a client's model reads instead of a result, written for it to act on.
import type { z } from 'zod'
import type { WriteApprovalRequest } from '../../shared/context-adapters/types'
import { hubToolGroupName, type HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import type { HubToolResult } from '../../shared/mcp-hub/hub-tool-result'
import type { ExternalClient } from './external-client-store'
import { hubToolAnswer, hubToolError } from './hub-result-redaction'
import type { HubToolCall } from './hub-tool-call'

/** One sentence for an unknown token and a removed client, so neither can be told from the other. */
export const HUB_CONNECTION_REMOVED =
  'This Knotport connection was removed. Run knotport mcp attach again.'

export const changeIt = (client: ExternalClient): string =>
  `The owner can change this in Knotport → Settings → Connections → ${client.label}.`

export function argumentErrors(error: z.ZodError): string {
  const issues = error.issues.map(
    (issue) => `${issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''}${issue.message}`
  )
  return `These arguments don't fit the tool. ${issues.join('; ')}`
}

export function hubDenial(
  client: ExternalClient,
  group: HubToolGroup,
  reason: string,
  call: HubToolCall
): string {
  const service = hubToolGroupName(group)
  switch (reason) {
    case 'write_forbidden':
      return `${client.label} may read ${service} but not change it.`
    case 'repo_not_allowed':
      return `${client.label} may not write to ${call.targetRepo ?? 'this repository'}.`
    case 'account_not_allowed':
      return `${client.label} may not use this ${service} account.`
    default:
      return `${service} is off for ${client.label}.`
  }
}

export function approvalAnswer(request: WriteApprovalRequest): HubToolResult {
  switch (request.status) {
    case 'executed':
      return hubToolAnswer(request.executionResult ?? { done: true }, {
        note: 'Approved by the owner.'
      })
    case 'rejected':
      return hubToolError('The owner declined this. Do not try it again unless they ask.')
    case 'failed':
      return hubToolError(request.executionError ?? 'The owner approved this, but it failed.')
    case 'expired':
      return hubToolError('The owner did not answer in time, so nothing was done.')
    case 'pending':
    case 'approved':
      return hubToolAnswer({
        status: 'waiting_for_owner',
        approvalId: request.id,
        summary: request.summary,
        next: 'Call knotport_approval_status with this approvalId. Do not repeat the write.'
      })
  }
}
