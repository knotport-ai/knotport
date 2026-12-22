import type { ContextAccessReason } from '../../shared/context-adapters/types'
import type { LiveConnectorPolicyInput } from './live-connector-policy-gate'

export function formatLiveConnectorDenialMessage(
  input: Pick<LiveConnectorPolicyInput, 'botId' | 'connector' | 'actionKind' | 'targetRepo'>,
  reason: Exclude<ContextAccessReason, 'allowed'>,
  approvalRequestId?: string
): string {
  const target = input.targetRepo ? ` on ${input.targetRepo}` : ''
  switch (reason) {
    case 'non_owner_denied':
      return `Connector "${String(input.connector)}" is off for non-owner turns (${input.actionKind}${target}).`
    case 'connector_off':
      return `Connector "${String(input.connector)}" is set to Off for bot "${input.botId}" (${input.actionKind}${target}).`
    case 'write_forbidden':
      return `Connector "${String(input.connector)}" is Read-only for bot "${input.botId}"; write "${input.actionKind}"${target} is blocked.`
    case 'repo_not_allowed':
      return `GitHub write "${input.actionKind}"${target} is blocked: repository is not in bot "${input.botId}"'s allowedRepos allowlist.`
    case 'account_not_allowed':
      return `Connector "${String(input.connector)}" is limited to other accounts for bot "${input.botId}" (${input.actionKind}${target}).`
    case 'requires_write_approval':
      return `Write "${input.actionKind}" on "${String(input.connector)}"${target} requires owner confirmation (approval request ${approvalRequestId ?? 'queued'}).`
  }
}

/** Extracts a normalized lowercase `owner/repo` slug from GitHub refs, URLs, or `owner/repo` strings. */
export function parseGitHubTargetRepo(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') {
    return null
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  const urlMatch = /github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)/i.exec(trimmed)
  if (urlMatch?.[1] && urlMatch[2]) {
    return `${urlMatch[1]}/${urlMatch[2].replace(/\.git$/i, '')}`.toLowerCase()
  }
  const colonMatch = /^github:([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)/i.exec(trimmed)
  if (colonMatch?.[1] && colonMatch[2]) {
    return `${colonMatch[1]}/${colonMatch[2]}`.toLowerCase()
  }
  const colonParts = /^github:([A-Za-z0-9._-]+):([A-Za-z0-9._-]+)/i.exec(trimmed)
  if (colonParts?.[1] && colonParts[2]) {
    return `${colonParts[1]}/${colonParts[2]}`.toLowerCase()
  }
  const slugMatch = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)(?:[#@].*)?$/.exec(trimmed)
  if (slugMatch?.[1] && slugMatch[2]) {
    return `${slugMatch[1]}/${slugMatch[2]}`.toLowerCase()
  }
  return null
}
