import { homedir } from 'node:os'
import { join } from 'node:path'
import type { UsageReadingAccount } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { peekClaudeFolderUsageScope } from '../../../claude-accounts/sign-in/claude-account-folder'
import type { ClaudeFolderUsageScope } from '../../../claude-accounts/sign-in/claude-folder-usage-scope'
import type { ClaudeRuntimeAuthPreparation } from '../../../claude-accounts/runtime-auth/runtime-auth-types'
import type { LiveUsageAccountResolver } from '../../../providers/accounts/provider-live-usage-accounts'
import { normalizeClaudeConfigDir } from '../../service/service-types'

export type ClaudeLiveUsageSlot = NonNullable<ReturnType<LiveUsageAccountResolver>> & {
  home?: string
}

export type ClaudeLiveAuthSnapshot = {
  configDir: string | null
  usageError?: string
  home: string | undefined
  provenance: string
  readingAccount?: UsageReadingAccount
  accountScope?: string | null
  planType?: string | null
}

function peekFolderScope(
  configDir: string | null,
  home: string | undefined,
  isSystemSlot: boolean
): ClaudeFolderUsageScope | undefined {
  const dir = isSystemSlot ? configDir : home
  if (dir) {
    return peekClaudeFolderUsageScope(join(dir, '.claude.json'))
  }
  const userHome = homedir()
  return (
    peekClaudeFolderUsageScope(join(userHome, '.claude.json')) ??
    peekClaudeFolderUsageScope(join(userHome, '.claude', '.claude.json'))
  )
}

export function resolveClaudeSnapshotConfigDir(
  authPreparation: ClaudeRuntimeAuthPreparation | undefined,
  userConfigDir: string | null | undefined,
  envConfigDir: string | null | undefined
): string | null {
  return normalizeClaudeConfigDir(
    authPreparation?.envPatch.CLAUDE_CONFIG_DIR ?? userConfigDir ?? envConfigDir
  )
}

export function buildClaudeLiveAuthSnapshot(
  configDir: string | null,
  authPreparation: ClaudeRuntimeAuthPreparation | undefined,
  folderUsageScope?: ClaudeFolderUsageScope
): ClaudeLiveAuthSnapshot {
  return {
    configDir,
    home: authPreparation?.configDir,
    usageError: authPreparation?.usageError,
    provenance: authPreparation?.provenance ?? 'system',
    readingAccount: authPreparation?.readingAccount,
    ...(folderUsageScope
      ? { accountScope: folderUsageScope.accountScope, planType: folderUsageScope.planType }
      : {})
  }
}

export function didClaudeAuthSnapshotChange(
  previous: ClaudeLiveAuthSnapshot | null,
  next: ClaudeLiveAuthSnapshot,
  liveProvenance: string | undefined
): boolean {
  return (
    liveProvenance !== next.provenance ||
    (previous !== null &&
      (next.configDir !== previous.configDir ||
        next.home !== previous.home ||
        next.accountScope !== previous.accountScope ||
        next.usageError !== previous.usageError))
  )
}

export function resolveClaudeLiveAuthSnapshot(
  configDir: string | null,
  slot: ClaudeLiveUsageSlot | undefined,
  fallback: ClaudeLiveAuthSnapshot | null
): ClaudeLiveAuthSnapshot | null {
  if (!slot) {
    return fallback
  }
  const isSystemSlot = slot.account.accountId === null
  const home = slot.home ?? configDir ?? fallback?.home
  const provenance = isSystemSlot ? 'system' : `profile:${slot.account.accountId}`
  const fallbackScope =
    fallback && fallback.provenance === provenance && fallback.configDir === configDir
      ? { accountScope: fallback.accountScope, planType: fallback.planType }
      : undefined
  const folderScope = peekFolderScope(configDir, home, isSystemSlot) ?? fallbackScope
  return {
    configDir,
    home,
    provenance,
    readingAccount: slot.account,
    ...(folderScope ? folderScope : {})
  }
}

export function resolveClaudeStorageConfigDir(
  snapshot: Pick<ClaudeLiveAuthSnapshot, 'home' | 'configDir'> | null
): string | null {
  return snapshot ? (normalizeClaudeConfigDir(snapshot.home) ?? snapshot.configDir) : null
}
