import type {
  AiVaultAgent,
  AiVaultScanIssue,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { extractString } from '../../../../shared/text/trimmed-string'
import { splitWorktreeIdForFilesystem } from '../../../../shared/worktree/id'
import type { TranscriptMessage } from '../../transcripts/session-transcript-consumers'

export type KnotportJournalDiscoveryRow = {
  sessionId: string
  nativeId: string | null
  agent: AiVaultAgent
  cwd: string | null
  mtimeMs: number
  lastSequence: number
}

export type KnotportJournalDiscoverValue = {
  rows: KnotportJournalDiscoveryRow[]
  issues: AiVaultScanIssue[]
}

export type KnotportJournalCaptureValue = {
  session: AiVaultSession | null
  messages: TranscriptMessage[]
}

export type KnotportJournalDiscoverRequest = {
  id: number
  kind: 'knotportJournalDiscover'
  dbPath: string
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type KnotportJournalParseRequest = {
  id: number
  kind: 'knotportJournalParse'
  dbPath: string
  knotportSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type KnotportJournalCaptureRequest = {
  id: number
  kind: 'knotportJournalCapture'
  dbPath: string
  knotportSessionId: string
  platform: NodeJS.Platform
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}

export type KnotportJournalSqliteRequest =
  | KnotportJournalDiscoverRequest
  | KnotportJournalParseRequest
  | KnotportJournalCaptureRequest

export type KnotportJournalSqliteResponse =
  | { id: number; ok: true; kind: 'knotportJournalDiscover'; value: KnotportJournalDiscoverValue }
  | { id: number; ok: true; kind: 'knotportJournalParse'; value: AiVaultSession | null }
  | { id: number; ok: true; kind: 'knotportJournalCapture'; value: KnotportJournalCaptureValue }
  | { id: number; ok: false; error: string }

export function isKnotportJournalSqliteRequest(request: {
  kind: string
}): request is KnotportJournalSqliteRequest {
  return (
    request.kind === 'knotportJournalDiscover' ||
    request.kind === 'knotportJournalParse' ||
    request.kind === 'knotportJournalCapture'
  )
}

export function resolveKnotportJournalRecordCwd(
  launchDirectory: string | null,
  workspaceId: string | null,
  workspaceKind: string | null,
  folderWorkspacePathsById?: Readonly<Record<string, string>>
): string | null {
  if (launchDirectory) {
    return launchDirectory
  }
  if (!workspaceId) {
    return null
  }
  if (workspaceKind === 'folder') {
    return extractString(folderWorkspacePathsById?.[workspaceId])
  }
  return splitWorktreeIdForFilesystem(workspaceId)?.worktreePath ?? null
}
