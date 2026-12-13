import { createHash } from 'node:crypto'

export type ClaudeFolderUsageScope = {
  /** Opaque non-secret hash of the folder's signed-in account (email + org), or null when signed out. */
  accountScope: string | null
  /** Non-secret subscription tier/plan label inferred from Claude's local account metadata. */
  planType: string | null
}

export function inferClaudePlanType(account: {
  planDisplayName?: string | null
  organizationType?: string | null
  organizationRateLimitTier?: string | null
  userRateLimitTier?: string | null
}): string | null {
  const tier = account.userRateLimitTier ?? account.organizationRateLimitTier ?? ''
  if (/max_20x/i.test(tier)) {
    return 'max_20x'
  }
  if (/max_5x/i.test(tier)) {
    return 'max_5x'
  }
  if (/(?:^|_)max(?:$|_)/i.test(tier)) {
    return 'max'
  }
  if (/(?:^|_)pro(?:$|_)/i.test(tier)) {
    return 'pro'
  }
  if (account.planDisplayName) {
    return account.planDisplayName
  }
  if (account.organizationType === 'claude_max') {
    return 'max'
  }
  if (account.organizationType === 'claude_pro') {
    return 'pro'
  }
  return null
}

export function claudeFolderAccountScope(
  login: { email: string; organizationUuid?: string | null } | null
): string | null {
  if (!login?.email) {
    return null
  }
  return createHash('sha256')
    .update(`${login.email.trim().toLowerCase()}\0${login.organizationUuid ?? ''}`)
    .digest('hex')
    .slice(0, 16)
}
