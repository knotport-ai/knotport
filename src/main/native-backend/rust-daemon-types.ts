export type RustExecutionEngine =
  | { kind: 'gix' }
  | { kind: 'git_cli'; reason: string | Record<string, string> }

export type RustDaemonHealth = {
  service: string
  version: string
  rustGitEnabled: boolean
  gitConcurrency: number
}

export type RustGitStatusEntry = {
  path: string
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'untracked'
  area: 'staged' | 'unstaged' | 'untracked'
  oldPath?: string
  added?: number
  removed?: number
}

export type RustGitUpstreamStatus = {
  hasUpstream: boolean
  upstreamName?: string
  ahead: number
  behind: number
}

export type RustGitStatusSnapshot = {
  head: string | null
  branch: string | null
  upstream: RustGitUpstreamStatus
  entries: RustGitStatusEntry[]
  engine: RustExecutionEngine
}

export type RustGitHeadInfo = {
  headOid: string | null
  branch: string | null
  isDetached: boolean
  isUnborn: boolean
  upstreamName: string | null
  upstreamOid: string | null
  engine: RustExecutionEngine
}

export type RustGitRefEntry = {
  fullName: string
  shortName: string
  targetOid: string | null
  isSymbolic: boolean
  symbolicTarget: string | null
}

export type RustGitRefListResult = {
  refs: RustGitRefEntry[]
  engine: RustExecutionEngine
}

export type RustGitBlobItem = {
  oid: string
  found: boolean
  objectKind: string | null
  size: number | null
  tooLarge: boolean
  contentBase64: string | null
}

export type RustGitBlobBatchResult = {
  blobs: RustGitBlobItem[]
  engine: RustExecutionEngine
}

export type RustGitAheadBehind = {
  ahead: number
  behind: number
  engine: RustExecutionEngine
}

export type RustJournalWriteStep = {
  item_id: string
  ordinal: number
  revision?: number
  sequence?: number
  sequence_index?: number
  owner_fence?: number
  kind?: string | null
  message_role?: string | null
  payload_json: string
  wire_json?: string | null
}

export type RustJournalWriteReceipt = {
  requestId: number
  stepsWritten: number
  batchSize: number
}

export type RustJournalPageItem = {
  ordinal: number
  itemId: string
  revision: number
  sequence: number
  payload: unknown
}

export type RustJournalPage = {
  sessionId: string
  epoch: string
  nextCursor: number | null
  hasMore: boolean
  items: RustJournalPageItem[]
}

export type RustDaemonRequestOptions = {
  signal?: AbortSignal
  timeoutMs?: number
}
