import {
  formatGeneratedWorktreeName,
  parseGeneratedWorktreeName
} from '../worktree/naming/generated-worktree-name'

export const CLIENT_WORKTREE_CREATE_MAX_ATTEMPTS = 25

// Older runtimes return conflicts instead of suffix-retrying internally; share the client fallback policy.
const RETRYABLE_WORKTREE_CREATE_CONFLICT_PATTERNS = [
  /already exists locally/i,
  /already exists on a remote/i,
  /^Branch ".+" already exists\./i,
  /already has pr #\d+/i
]

export function getClientWorktreeCreateCandidate(value: string, attempt: number): string {
  return attempt === 0 ? value : `${value}-${attempt + 1}`
}

export function getGeneratedWorktreeCreateRetryCandidate(value: string, attempt: number): string {
  const identity = parseGeneratedWorktreeName(value)
  return identity
    ? formatGeneratedWorktreeName(identity.dateKey, identity.sequence + attempt)
    : getClientWorktreeCreateCandidate(value, attempt)
}

export function isRetryableWorktreeCreateConflict(message: string): boolean {
  return RETRYABLE_WORKTREE_CREATE_CONFLICT_PATTERNS.some((pattern) => pattern.test(message))
}
