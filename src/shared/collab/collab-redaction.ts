// Removes secrets and machine paths from what agents write into a Project's shared context.
import { redactSecretLike } from '../crash-reporting/crash-report-redaction'

export type CollabPathRoots = {
  homeDir: string
  /** Worktree and repository folders; a path inside one is written relative to it. */
  repoRoots: readonly string[]
}

/** Only a drive-letter path compares without case; POSIX hosts can tell `Docs` from `docs`. */
function sameCase(path: string): string {
  return /^[A-Za-z]:/.test(path) ? path.toLowerCase() : path
}

function normalizeRoot(root: string): string {
  return root.replace(/\\/g, '/').replace(/\/+$/, '')
}

function rootsLongestFirst(roots: CollabPathRoots): string[] {
  return roots.repoRoots
    .map(normalizeRoot)
    .filter((root) => root.length > 1)
    .sort((a, b) => b.length - a.length)
}

/** Matches a folder path in prose with either separator, not as the front of a longer name. */
function rootPattern(root: string): RegExp {
  const parts = root.split('/').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const flags = /^[A-Za-z]:/.test(root) ? 'gi' : 'g'
  return new RegExp(
    `(?<![A-Za-z0-9._~-])${parts.join('[\\\\/]')}(?![A-Za-z0-9_-])([\\\\/])?`,
    flags
  )
}

export function redactCollabText(text: string, roots: CollabPathRoots): string {
  let clean = redactSecretLike(text)
  for (const root of rootsLongestFirst(roots)) {
    clean = clean.replace(rootPattern(root), (_match, separator?: string) => (separator ? '' : '.'))
  }
  const home = normalizeRoot(roots.homeDir)
  return home.length > 1
    ? clean.replace(rootPattern(home), (_match, separator?: string) => (separator ? '~/' : '~'))
    : clean
}

/** The path relative to the repository holding it, with `/` separators; null when none holds it. */
export function collabRelativePath(path: string, roots: CollabPathRoots): string | null {
  const normalized = path.trim().replace(/\\/g, '/')
  if (!normalized) {
    return null
  }
  let relative = normalized
  if (normalized.startsWith('/') || normalized.startsWith('~') || /^[A-Za-z]:/.test(normalized)) {
    const root = rootsLongestFirst(roots).find((candidate) =>
      sameCase(normalized).startsWith(`${sameCase(candidate)}/`)
    )
    if (!root) {
      return null
    }
    relative = normalized.slice(root.length + 1)
  }
  const parts: string[] = []
  for (const part of relative.split('/')) {
    if (part === '..' && parts.length === 0) {
      return null
    }
    if (part === '..') {
      parts.pop()
    } else if (part && part !== '.') {
      parts.push(part)
    }
  }
  return parts.length > 0 ? parts.join('/') : null
}

/** Keeps the references that name a file inside the repository, and drops the rest. */
export function relativizeCollabRefs(refs: readonly string[], roots: CollabPathRoots): string[] {
  return [
    ...new Set(
      refs
        .map((ref) => collabRelativePath(ref, roots))
        .filter((ref): ref is string => ref !== null)
        .map((ref) => redactSecretLike(ref))
    )
  ]
}
