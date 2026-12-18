// Kept free of copy catalogs so main-process code can import it without bundling localized strings.
type UsageFailureSource = {
  provider: string
  status?: string
  error?: string | null
  usageMetadata?: { failureKind?: string; claudeSessionReason?: string }
}

export const CLAUDE_LIVE_SESSION_USAGE_MESSAGE = 'Usage appears when a Claude session runs.'

/** Claude usage is enabled (not disabled) and waiting for an official statusLine session reading. */
export function isClaudeLiveSessionWaiting(p: UsageFailureSource | null | undefined): boolean {
  return Boolean(
    p &&
    p.provider === 'claude' &&
    (p.status === undefined || p.status === 'unavailable') &&
    p.usageMetadata?.failureKind === 'usage-unavailable' &&
    (p.usageMetadata.claudeSessionReason === 'expired' ||
      p.usageMetadata.claudeSessionReason === 'no-reading' ||
      (!p.usageMetadata.claudeSessionReason && p.error === CLAUDE_LIVE_SESSION_USAGE_MESSAGE))
  )
}

/** An idle login's access token lapsed, not the login: Claude refreshes it the next time it runs. */
export function isClaudeUsageWaitingForClaude(p: UsageFailureSource): boolean {
  return p.provider === 'claude' && p.usageMetadata?.failureKind === 'stale-token'
}

/** An unselected Codex login's access token lapsed; Codex renews it the next time it runs there. */
export function isCodexUsageWaitingForCodex(p: UsageFailureSource): boolean {
  return p.provider === 'codex' && p.usageMetadata?.failureKind === 'delegated-refresh-required'
}

/** The CLI renews its own login on its next run, so the status bar shows calm text, not an alert. */
export function isUsageWaitingForCli(p: UsageFailureSource): boolean {
  return isClaudeUsageWaitingForClaude(p) || isCodexUsageWaitingForCodex(p)
}
