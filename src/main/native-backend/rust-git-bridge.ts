import type { GitStatusEntry } from '../../shared/git/status/git-status-types'
import { wslDistroForCommand } from '../../shared/file-access/wsl-paths'
import type { GitRuntimeOptions } from '../git/command-runner/git-runtime-options'
import { hasRelocatingGitEnv } from '../git/source-control/resolve-git-dir'
import type { GetStatusOptions } from '../git/source-control/status/get-status-options'
import { isRustGitEnabled } from './rust-backend-flags'
import {
  requestRustGitCatFileBatch,
  requestRustGitForEachRef,
  requestRustGitHead,
  requestRustGitRevListAheadBehind,
  requestRustGitStatus
} from './rust-daemon-rpc'
import type { RustGitHeadInfo, RustGitRefEntry } from './rust-daemon-types'

const UNSAFE_SPEC_RE = /[\r\n\0]/

export type RustGitStatusReadResult = {
  entries: GitStatusEntry[]
  head: string
  branch?: string
  upstreamName?: string
  upstreamAheadBehind?: { ahead: number; behind: number }
  didHitLimit: boolean
  statusLength: number
  lineStatsAttached: boolean
}

export type RustGitBlobOutcome =
  | { kind: 'blob'; buffer: Buffer }
  | { kind: 'too-large' }
  | { kind: 'fallback' }

function isWslPathString(worktreePath: string): boolean {
  const lower = worktreePath.toLowerCase()
  return (
    lower.startsWith('\\\\wsl$\\') ||
    lower.startsWith('\\\\wsl.localhost\\') ||
    lower.startsWith('//wsl$/') ||
    lower.startsWith('//wsl.localhost/')
  )
}

/**
 * Gate for read-only `knotport-git` hot paths. Write/network commands never call this bridge;
 * WSL paths, relocating Git env vars, and disabled flags fall back immediately to legacy `git` CLI.
 */
export function isRustGitEligible(
  worktreePath: string,
  options: Pick<GitRuntimeOptions, 'wslDistro' | 'signal'> = {}
): boolean {
  if (!isRustGitEnabled()) {
    return false
  }
  if (options.signal?.aborted) {
    return false
  }
  if (
    options.wslDistro ||
    wslDistroForCommand(worktreePath) !== null ||
    isWslPathString(worktreePath)
  ) {
    return false
  }
  if (hasRelocatingGitEnv()) {
    return false
  }
  return true
}

/**
 * Attempts a read-only worktree status + numstat scan through `knotport-git` (`gix`).
 * Returns null whenever the feature flag is off, the binary is absent, or `knotport-git`
 * detected a CLI-only condition (submodules, sparse-checkout, textconv/filters, WSL, or error).
 */
export async function tryReadRustGitStatus(
  worktreePath: string,
  options: GetStatusOptions,
  limit: number
): Promise<RustGitStatusReadResult | null> {
  if (options.includeIgnored || !isRustGitEligible(worktreePath, options)) {
    return null
  }
  const includeLineStats = options.includeLineStats !== false
  const snapshot = await requestRustGitStatus(
    {
      path: worktreePath,
      interactive: options.admissionTier !== 'background',
      includeLineStats
    },
    { signal: options.signal }
  )
  // Fall back to Electron's native git CLI pipeline when knotport-git itself fell back to CLI
  // (submodules, sparse-checkout, textconv/filters) so all Electron-specific parsers stay active.
  if (!snapshot || snapshot.engine.kind !== 'gix') {
    return null
  }

  const totalCount = snapshot.entries.length
  const didHitLimit = limit !== 0 && totalCount > limit
  const rawEntries = didHitLimit ? snapshot.entries.slice(0, limit) : snapshot.entries
  const lineStatsAttached = includeLineStats && !didHitLimit

  const entries: GitStatusEntry[] = rawEntries.map((entry) => ({
    path: entry.path,
    status: entry.status,
    area: entry.area,
    ...(entry.oldPath !== undefined ? { oldPath: entry.oldPath } : {}),
    ...(lineStatsAttached && entry.added !== undefined ? { added: entry.added } : {}),
    ...(lineStatsAttached && entry.removed !== undefined ? { removed: entry.removed } : {})
  }))

  const branch = snapshot.branch
    ? snapshot.branch.startsWith('refs/')
      ? snapshot.branch
      : `refs/heads/${snapshot.branch}`
    : undefined

  return {
    entries,
    head: snapshot.head ?? '(initial)',
    ...(branch ? { branch } : {}),
    ...(snapshot.upstream.hasUpstream && snapshot.upstream.upstreamName
      ? {
          upstreamName: snapshot.upstream.upstreamName,
          upstreamAheadBehind: {
            ahead: snapshot.upstream.ahead,
            behind: snapshot.upstream.behind
          }
        }
      : {}),
    didHitLimit,
    statusLength: totalCount,
    lineStatsAttached
  }
}

export async function tryReadRustGitHead(
  worktreePath: string,
  options: GitRuntimeOptions = {}
): Promise<RustGitHeadInfo | null> {
  if (!isRustGitEligible(worktreePath, options)) {
    return null
  }
  const info = await requestRustGitHead({ path: worktreePath }, { signal: options.signal })
  if (!info || info.engine.kind !== 'gix') {
    return null
  }
  return info
}

export async function tryReadRustGitRefs(
  worktreePath: string,
  prefix?: string,
  options: GitRuntimeOptions = {}
): Promise<RustGitRefEntry[] | null> {
  if (!isRustGitEligible(worktreePath, options)) {
    return null
  }
  const result = await requestRustGitForEachRef(
    { path: worktreePath, ...(prefix ? { prefix } : {}) },
    { signal: options.signal }
  )
  if (!result || result.engine.kind !== 'gix') {
    return null
  }
  return result.refs
}

export async function tryReadRustGitAheadBehind(
  worktreePath: string,
  localRev: string,
  upstreamRev: string,
  options: GitRuntimeOptions = {}
): Promise<{ ahead: number; behind: number } | null> {
  if (!isRustGitEligible(worktreePath, options)) {
    return null
  }
  const result = await requestRustGitRevListAheadBehind(
    { path: worktreePath, localRev, upstreamRev },
    { signal: options.signal }
  )
  if (!result || result.engine.kind !== 'gix') {
    return null
  }
  return { ahead: result.ahead, behind: result.behind }
}

/**
 * Reads a single tree/commit blob spec (`<rev>:<path>`) via `knotport-git`.
 * Index specs (`:<path>`), non-blob objects, missing objects, and CLI-fallback repos return
 * `{ kind: 'fallback' }` so `git-blob-read.ts` runs its exact git CLI and error diagnostics.
 */
export async function tryReadRustGitBlob(
  worktreePath: string,
  spec: string,
  maxBytes: number,
  options: GitRuntimeOptions = {}
): Promise<RustGitBlobOutcome> {
  if (
    !spec ||
    spec.startsWith(':') ||
    UNSAFE_SPEC_RE.test(spec) ||
    !isRustGitEligible(worktreePath, options)
  ) {
    return { kind: 'fallback' }
  }
  const batch = await requestRustGitCatFileBatch(
    { path: worktreePath, oids: [spec], maxBytes },
    { signal: options.signal }
  )
  if (!batch || batch.engine.kind !== 'gix' || batch.blobs.length !== 1) {
    return { kind: 'fallback' }
  }
  const blob = batch.blobs[0]
  if (!blob.found || blob.objectKind !== 'blob') {
    return { kind: 'fallback' }
  }
  if (blob.tooLarge) {
    return { kind: 'too-large' }
  }
  if (blob.contentBase64 === null) {
    return { kind: 'fallback' }
  }
  return { kind: 'blob', buffer: Buffer.from(blob.contentBase64, 'base64') }
}
