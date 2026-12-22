import type {
  BotConnectorPermissionMode,
  ContextAccessDecision,
  ContextCallerContext,
  ContextConnectorId,
  ContextOperation,
  ContextWriteAction
} from './types'

const GITHUB_REPO_SLUG_PATTERN = /^[a-z0-9._-]+\/[a-z0-9._-]+$/

/** Normalizes a list of GitHub `owner/repo` entries to deduplicated lowercase slugs. */
export function normalizeAllowedGitHubRepos(repos: readonly string[] | null | undefined): string[] {
  if (!repos || repos.length === 0) {
    return []
  }
  const normalized: string[] = []
  const seen = new Set<string>()
  for (const raw of repos) {
    if (typeof raw !== 'string') {
      continue
    }
    const slug = raw.trim().toLowerCase()
    if (!GITHUB_REPO_SLUG_PATTERN.test(slug) || seen.has(slug)) {
      continue
    }
    seen.add(slug)
    normalized.push(slug)
  }
  return normalized
}

/** Extracts a normalized lowercase `owner/repo` slug from a GitHub write action payload. */
export function extractGitHubWriteRepoSlug(
  action: ContextWriteAction | null | undefined
): string | null {
  const payload = action?.payload
  if (!payload || typeof payload !== 'object') {
    return null
  }
  const explicitOwner = typeof payload.owner === 'string' ? payload.owner.trim() : ''
  const explicitRepo = typeof payload.repo === 'string' ? payload.repo.trim() : ''
  const rawSlug =
    explicitOwner && explicitRepo && !explicitRepo.includes('/')
      ? `${explicitOwner}/${explicitRepo}`
      : explicitRepo.includes('/')
        ? explicitRepo
        : ''
  const slug = rawSlug.trim().toLowerCase()
  return GITHUB_REPO_SLUG_PATTERN.test(slug) ? slug : null
}

/** Returns true for high-impact GitHub PR approval reviews, which must never run under silent auto_write. */
export function isGitHubPrApproveAction(action: ContextWriteAction | null | undefined): boolean {
  if (!action) {
    return false
  }
  const actionKind =
    action.action ||
    (typeof (action as { kind?: unknown }).kind === 'string'
      ? String((action as { kind?: unknown }).kind)
      : '')
  if (actionKind !== 'update_pr_review') {
    return false
  }
  const event = String(action.payload?.event ?? '')
    .trim()
    .toUpperCase()
  return event === 'APPROVE'
}

export type EvaluateBotConnectorAccessInput = {
  botId: string
  connectorId: ContextConnectorId
  mode: BotConnectorPermissionMode | null | undefined
  operation: ContextOperation
  caller: ContextCallerContext
  writeAction?: ContextWriteAction
  /** Explicit per-bot GitHub repository allowlist (`owner/repo`, case-insensitive). */
  allowedRepos?: readonly string[] | null
  /** The accounts the grant is narrowed to; absent is every account. */
  accounts?: readonly string[]
  /** The account this call acts as. A narrowed grant refuses a call that names none. */
  accountId?: string
  /** The grant row itself records reach to every repository (a baseline or migrated bot). */
  allRepos?: boolean
}

/** Account ids are emails and logins, which no provider tells apart by case. */
export function namesAllowedAccount(
  accounts: readonly string[],
  accountId: string | undefined
): boolean {
  const wanted = accountId?.trim().toLowerCase()
  return Boolean(wanted) && accounts.some((account) => account.trim().toLowerCase() === wanted)
}

function isPrivateConnectorDeniedForCaller(
  connectorId: ContextConnectorId,
  caller: ContextCallerContext
): boolean {
  const isRestrictedCaller =
    !caller.isOwner || caller.isGroup === true || caller.isExternalSandbox === true
  if (!isRestrictedCaller) {
    return false
  }
  return !(caller.explicitlyScopedConnectorIds?.includes(connectorId) ?? false)
}

function buildWriteApprovalDecision(
  input: EvaluateBotConnectorAccessInput
): Extract<ContextAccessDecision, { decision: 'requires_approval' }> {
  const actionName = input.writeAction?.action ?? 'write'
  const summary =
    input.writeAction?.summary ?? `Execute ${actionName} on ${String(input.connectorId)}`
  return {
    allowed: false,
    decision: 'requires_approval',
    reason: 'requires_write_approval',
    mode: 'ask_on_write',
    approvalRequest: {
      botId: input.botId,
      connectorId: input.connectorId,
      accountId: input.writeAction?.accountId,
      action: actionName,
      payload: input.writeAction?.payload ?? {},
      summary,
      idempotencyKey: input.writeAction?.idempotencyKey
    }
  }
}

export function evaluateBotConnectorAccess(
  input: EvaluateBotConnectorAccessInput
): ContextAccessDecision {
  const mode: BotConnectorPermissionMode = input.mode ?? 'off'

  if (isPrivateConnectorDeniedForCaller(input.connectorId, input.caller)) {
    return {
      allowed: false,
      decision: 'deny',
      reason: 'non_owner_denied',
      mode
    }
  }

  if (mode === 'off') {
    return {
      allowed: false,
      decision: 'deny',
      reason: 'connector_off',
      mode
    }
  }

  if (input.accounts !== undefined && !namesAllowedAccount(input.accounts, input.accountId)) {
    return {
      allowed: false,
      decision: 'deny',
      reason: 'account_not_allowed',
      mode
    }
  }

  if (input.operation === 'read') {
    return {
      allowed: true,
      decision: 'allow',
      reason: 'allowed',
      mode
    }
  }

  if (mode === 'read') {
    return {
      allowed: false,
      decision: 'deny',
      reason: 'write_forbidden',
      mode
    }
  }

  if (input.connectorId === 'github') {
    const hasExplicitAllowlist = input.allowedRepos !== undefined && input.allowedRepos !== null
    const normalizedAllowlist = hasExplicitAllowlist
      ? normalizeAllowedGitHubRepos(input.allowedRepos)
      : []
    const targetRepo = extractGitHubWriteRepoSlug(input.writeAction)

    // Never infer wildcard auto_write across all GitHub repos (only a row that says so has it), and always enforce any configured allowlist.
    if (mode === 'auto_write' && !(input.allRepos === true && !hasExplicitAllowlist)) {
      if (
        normalizedAllowlist.length === 0 ||
        !targetRepo ||
        !normalizedAllowlist.includes(targetRepo)
      ) {
        return {
          allowed: false,
          decision: 'deny',
          reason: 'repo_not_allowed',
          mode
        }
      }
    } else if (hasExplicitAllowlist) {
      if (
        normalizedAllowlist.length === 0 ||
        !targetRepo ||
        !normalizedAllowlist.includes(targetRepo)
      ) {
        return {
          allowed: false,
          decision: 'deny',
          reason: 'repo_not_allowed',
          mode
        }
      }
    }

    // High-impact PR APPROVE reviews always require explicit owner confirmation (never silent auto_write).
    if (isGitHubPrApproveAction(input.writeAction)) {
      return buildWriteApprovalDecision(input)
    }
  }

  if (mode === 'ask_on_write') {
    return buildWriteApprovalDecision(input)
  }

  return {
    allowed: true,
    decision: 'allow',
    reason: 'allowed',
    mode: 'auto_write'
  }
}
