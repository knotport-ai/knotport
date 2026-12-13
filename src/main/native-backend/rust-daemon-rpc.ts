import { requestRustDaemon } from './rust-daemon-client'
import type {
  RustDaemonHealth,
  RustDaemonRequestOptions,
  RustGitAheadBehind,
  RustGitBlobBatchResult,
  RustGitHeadInfo,
  RustGitRefListResult,
  RustGitStatusSnapshot,
  RustJournalPage,
  RustJournalWriteReceipt,
  RustJournalWriteStep
} from './rust-daemon-types'

export function requestRustDaemonHealth(
  options?: RustDaemonRequestOptions
): Promise<RustDaemonHealth | null> {
  return requestRustDaemon<RustDaemonHealth>({ op: 'health' }, options)
}

export function requestRustGitStatus(
  params: {
    path: string
    interactive?: boolean
    includeLineStats?: boolean
    wslDistro?: string
    cliOnly?: boolean
  },
  options?: RustDaemonRequestOptions
): Promise<RustGitStatusSnapshot | null> {
  return requestRustDaemon<RustGitStatusSnapshot>(
    {
      op: 'git-status',
      path: params.path,
      interactive: params.interactive ?? true,
      include_line_stats: params.includeLineStats ?? true,
      ...(params.wslDistro ? { wsl_distro: params.wslDistro } : {}),
      ...(params.cliOnly ? { cli_only: true } : {})
    },
    options
  )
}

export function requestRustGitHead(
  params: { path: string; wslDistro?: string; cliOnly?: boolean },
  options?: RustDaemonRequestOptions
): Promise<RustGitHeadInfo | null> {
  return requestRustDaemon<RustGitHeadInfo>(
    {
      op: 'git-head',
      path: params.path,
      ...(params.wslDistro ? { wsl_distro: params.wslDistro } : {}),
      ...(params.cliOnly ? { cli_only: true } : {})
    },
    options
  )
}

export function requestRustGitForEachRef(
  params: { path: string; prefix?: string; wslDistro?: string; cliOnly?: boolean },
  options?: RustDaemonRequestOptions
): Promise<RustGitRefListResult | null> {
  return requestRustDaemon<RustGitRefListResult>(
    {
      op: 'git-for-each-ref',
      path: params.path,
      ...(params.prefix ? { prefix: params.prefix } : {}),
      ...(params.wslDistro ? { wsl_distro: params.wslDistro } : {}),
      ...(params.cliOnly ? { cli_only: true } : {})
    },
    options
  )
}

export function requestRustGitCatFileBatch(
  params: {
    path: string
    oids: readonly string[]
    maxBytes?: number
    wslDistro?: string
    cliOnly?: boolean
  },
  options?: RustDaemonRequestOptions
): Promise<RustGitBlobBatchResult | null> {
  return requestRustDaemon<RustGitBlobBatchResult>(
    {
      op: 'git-cat-file-batch',
      path: params.path,
      oids: params.oids,
      ...(params.maxBytes !== undefined ? { max_bytes: params.maxBytes } : {}),
      ...(params.wslDistro ? { wsl_distro: params.wslDistro } : {}),
      ...(params.cliOnly ? { cli_only: true } : {})
    },
    options
  )
}

export function requestRustGitRevListAheadBehind(
  params: {
    path: string
    localRev: string
    upstreamRev: string
    wslDistro?: string
    cliOnly?: boolean
  },
  options?: RustDaemonRequestOptions
): Promise<RustGitAheadBehind | null> {
  return requestRustDaemon<RustGitAheadBehind>(
    {
      op: 'git-rev-list-ahead-behind',
      path: params.path,
      local_rev: params.localRev,
      upstream_rev: params.upstreamRev,
      ...(params.wslDistro ? { wsl_distro: params.wslDistro } : {}),
      ...(params.cliOnly ? { cli_only: true } : {})
    },
    options
  )
}

export function requestRustJournalWriteBatch(
  params: {
    dbPath: string
    sessionId: string
    workspaceId?: string
    epoch: string
    urgent?: boolean
    savedAt?: number
    steps: readonly RustJournalWriteStep[]
  },
  options?: RustDaemonRequestOptions
): Promise<RustJournalWriteReceipt | null> {
  return requestRustDaemon<RustJournalWriteReceipt>(
    {
      op: 'journal-write-batch',
      db_path: params.dbPath,
      session_id: params.sessionId,
      workspace_id: params.workspaceId ?? 'default',
      epoch: params.epoch,
      urgent: params.urgent ?? false,
      saved_at: params.savedAt ?? Date.now(),
      steps: params.steps
    },
    options
  )
}

export function requestRustJournalReadPage(
  params: {
    dbPath: string
    sessionId: string
    epoch: string
    afterOrdinal?: number | null
    limit: number
  },
  options?: RustDaemonRequestOptions
): Promise<RustJournalPage | null> {
  return requestRustDaemon<RustJournalPage>(
    {
      op: 'journal-read-page',
      db_path: params.dbPath,
      session_id: params.sessionId,
      epoch: params.epoch,
      after_ordinal: params.afterOrdinal ?? null,
      limit: params.limit
    },
    options
  )
}

export function requestRustJournalPromote(
  dbPath: string,
  sessionId: string,
  options?: RustDaemonRequestOptions
): Promise<{ promoted: number } | null> {
  return requestRustDaemon<{ promoted: number }>(
    { op: 'journal-promote', db_path: dbPath, session_id: sessionId },
    options
  )
}

export function requestRustJournalClose(
  dbPath: string,
  options?: RustDaemonRequestOptions
): Promise<{ closed: boolean } | null> {
  return requestRustDaemon<{ closed: boolean }>({ op: 'journal-close', db_path: dbPath }, options)
}
