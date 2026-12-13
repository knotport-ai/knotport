import type { createAiVaultScopeCwdMatcher } from '../../../shared/ai-vault/scanning/ai-vault-scope-cwd-match'
import { throwIfAiVaultScanCancelled } from '../scan-lifecycle/ai-vault-scan-cancellation'
import {
  resolveSessionScopeCwd,
  storeSessionScopeCwd,
  type SessionScopeCwdStamp
} from '../parse-cache/session-parse-cache-store'
import type { FileWithMtime, SessionFileCandidate } from '../session-scanner-types'
import { AI_VAULT_SCOPE_CWD_SOURCES, matchesScopeCwd } from './session-scope-cwd'
import { isKnotportJournalSessionPath } from '../../../shared/ai-vault/session-display/knotport-journal-session-path'
import { sidecarUnchanged } from '../parse-cache/session-sidecar-stat'

/** Skip known absent or out-of-scope cwds; cache readable versions to avoid repeated header reads. */
export async function mayBeInScope(
  candidate: SessionFileCandidate,
  inScope: ReturnType<typeof createAiVaultScopeCwdMatcher>,
  platform: NodeJS.Platform,
  signal: AbortSignal | undefined
): Promise<boolean> {
  const { file } = candidate
  if (candidate.antigravityHistoryPath) {
    return true
  }
  const resolve = () =>
    resolveSessionScopeCwd(file.path, (stamp) => stampMatchesFile(stamp, file, platform))
  let known = resolve()
  const source = AI_VAULT_SCOPE_CWD_SOURCES[candidate.agent]
  if (known === 'read' && source.kind === 'read' && !isKnotportJournalSessionPath(file.path)) {
    const read = await source.readCwd(candidate, signal)
    throwIfAiVaultScanCancelled(signal)
    if (read !== null) {
      storeSessionScopeCwd(file.path, {
        mtimeMs: file.mtimeMs,
        sizeBytes: file.sizeBytes ?? null,
        platform,
        cwd: read.cwd,
        ...(file.sidecar === undefined ? {} : { sidecar: file.sidecar })
      })
    }
    known = resolve()
  }
  return typeof known === 'string' || matchesScopeCwd(candidate, known.cwd, inScope, signal)
}

export function stampMatchesFile(
  stamp: SessionScopeCwdStamp,
  file: FileWithMtime,
  platform: NodeJS.Platform
): boolean {
  return (
    stamp.platform === platform &&
    stamp.mtimeMs === file.mtimeMs &&
    (stamp.sizeBytes === null ||
      file.sizeBytes === undefined ||
      stamp.sizeBytes === file.sizeBytes) &&
    sidecarUnchanged(stamp.sidecar, file.sidecar)
  )
}
