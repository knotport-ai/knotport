// Inputs the immutable verifier runner stages into its sandbox: the candidate (a directory, or a
// single artifact file such as a Track D measurement), and a read-only database snapshot.

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { readJournalFormat, snapshotDatabase } from './sqlite-readonly.mjs'
import { VerifierRefusalError } from './verifier-checkout.mjs'

export const CANDIDATE_KINDS = Object.freeze(['directory', 'file', 'any'])

/** Resolve --candidate to a real path and say whether it is a file or a directory. */
export function resolveCandidate(value) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new VerifierRefusalError('invalid_argument', 'candidate is required', {})
  }
  const resolved = path.resolve(value)
  if (!existsSync(resolved)) {
    throw new VerifierRefusalError('invalid_argument', `candidate does not exist: ${value}`, {
      candidate: value
    })
  }
  const stats = statSync(resolved)
  if (!stats.isFile() && !stats.isDirectory()) {
    throw new VerifierRefusalError(
      'invalid_argument',
      `candidate is neither a file nor a directory: ${value}`,
      { candidate: value }
    )
  }
  return { path: realpathSync(resolved), kind: stats.isFile() ? 'file' : 'directory' }
}

/** Refuse a candidate whose kind the task does not accept (`success.candidate`, default directory). */
export function assertCandidateKind(candidate, expected = 'directory') {
  if (expected === 'any' || expected === candidate.kind) {
    return
  }
  throw new VerifierRefusalError(
    'invalid_argument',
    `candidate is a ${candidate.kind}, but this task grades a ${expected}: ${candidate.path}`,
    { candidate: candidate.path, expected, actual: candidate.kind }
  )
}

/**
 * A file candidate is copied into the sandbox so the verifier reads a private, read-only copy
 * and the sandbox never needs the candidate's parent directory. Directories are graded in place.
 */
export function stageCandidate(candidate, sandboxRoot) {
  if (candidate.kind === 'directory') {
    return candidate.path
  }
  const dir = path.join(sandboxRoot, 'candidate')
  mkdirSync(dir, { recursive: true })
  const staged = path.join(dir, path.basename(candidate.path))
  copyFileSync(candidate.path, staged)
  return staged
}

/** The candidate's git HEAD, or WORKTREE when it is not inside a repository. */
export function describeCandidateRef(candidate) {
  const cwd = candidate.kind === 'file' ? path.dirname(candidate.path) : candidate.path
  try {
    return execFileSync('git', ['-C', cwd, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return 'WORKTREE'
  }
}

/**
 * Stage --db as a self-contained rollback-journal snapshot. A WAL database copied as-is into a
 * read-only directory cannot be opened ("attempt to write a readonly database"). A file that is
 * not SQLite is staged byte for byte, so its verifier reports what it found.
 */
export function stageReadOnlyDatabase(dbPath, inputsDir) {
  const source = path.resolve(dbPath)
  if (!existsSync(source) || !statSync(source).isFile()) {
    throw new VerifierRefusalError('invalid_argument', `--db is not a file: ${dbPath}`, { dbPath })
  }
  mkdirSync(inputsDir, { recursive: true })
  const target = path.join(inputsDir, path.basename(source))
  if (readJournalFormat(source) === null) {
    copyFileSync(source, target)
    return target
  }
  try {
    return snapshotDatabase(source, target)
  } catch (error) {
    throw new VerifierRefusalError(
      'invalid_argument',
      `--db is not a readable SQLite database: ${error.message}`,
      {
        dbPath
      }
    )
  }
}
