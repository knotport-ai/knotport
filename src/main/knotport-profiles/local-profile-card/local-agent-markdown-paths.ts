import { relative, resolve } from 'node:path'
import type { LocalAgentMarkdownCategory } from '../../../shared/knotport-profiles/local-profile-card'

export const MAX_LOCAL_AGENT_MARKDOWN_BYTES = 256 * 1024
export const MAX_AGENT_ROOT_DEPTH = 3
export const MAX_SCANNED_SOURCES = 40

export const HOME_AGENT_SUBDIRS = ['.claude', '.codex', '.gemini', '.agents', '.knotport'] as const

export const EXCLUDED_DIRECTORY_NAMES = new Set([
  'node_modules',
  '.git',
  'cache',
  'caches',
  '.cache',
  'transcripts',
  'logs',
  'log',
  'tmp',
  'temp',
  'dist',
  'build',
  'out',
  '.next',
  'coverage',
  'vendor',
  'sessions',
  'history',
  'blobs',
  'backups',
  '.venv',
  'venv',
  '__pycache__',
  'plans',
  'plan',
  'scratch',
  'todos',
  'debug',
  'telemetry',
  'statsig',
  'file-history',
  'shell-snapshots',
  'ide'
])

const EXCLUDED_FILE_NAME_PATTERNS: readonly RegExp[] = [
  /^system-reminder-/i,
  /-(?:spec|plan|report)\.md$/i,
  /^(?:changelog|license|contributing|code_of_conduct|security)(?:[._-].*)?$/i
]

const WELL_KNOWN_FILE_NAMES = new Set([
  'agents.md',
  'claude.md',
  'soul.md',
  'memory.md',
  'user.md',
  'identity.md',
  'profile.md',
  'about.md',
  'gemini.md',
  'codex.md',
  'copilot.md',
  '.cursorrules'
])

const IDENTITY_FILE_NAMES = new Set(['soul.md', 'user.md', 'identity.md', 'profile.md', 'about.md'])

export const CATEGORY_ORDER: Record<LocalAgentMarkdownCategory, number> = {
  identity: 0,
  memory: 1,
  instructions: 2,
  workspace: 3
}

export function formatHomeDisplayPath(filePath: string, homeDirPath: string): string {
  const normalizedHome = resolve(homeDirPath)
  const normalizedTarget = resolve(filePath)
  const homeWithSep =
    normalizedHome.endsWith('/') || normalizedHome.endsWith('\\')
      ? normalizedHome
      : `${normalizedHome}/`
  const forwardHome = normalizedHome.replace(/\\/g, '/')
  const forwardTarget = normalizedTarget.replace(/\\/g, '/')
  const forwardHomeWithSep = homeWithSep.replace(/\\/g, '/')

  if (forwardTarget === forwardHome) {
    return '~'
  }
  if (forwardTarget.startsWith(forwardHomeWithSep)) {
    return `~/${forwardTarget.slice(forwardHomeWithSep.length)}`
  }
  return forwardTarget
}

export function classifyDiscoveredFile(
  fileName: string,
  fullPath: string,
  fromWorkspaceRoot: boolean
): LocalAgentMarkdownCategory {
  const lower = fileName.toLowerCase()
  const normalizedPath = fullPath.replace(/\\/g, '/').toLowerCase()
  if (IDENTITY_FILE_NAMES.has(lower)) {
    return 'identity'
  }
  if (lower === 'memory.md' || normalizedPath.includes('/memory/')) {
    return 'memory'
  }
  if (fromWorkspaceRoot) {
    return 'workspace'
  }
  return 'instructions'
}

export function isExcludedMarkdownFileName(fileName: string): boolean {
  const trimmed = fileName.trim()
  if (!trimmed) {
    return true
  }
  return EXCLUDED_FILE_NAME_PATTERNS.some((pattern) => pattern.test(trimmed))
}

export function hasExcludedPathSegment(fullPath: string, rootPath?: string): boolean {
  const target = rootPath ? relative(resolve(rootPath), resolve(fullPath)) : fullPath
  const segments = target.replace(/\\/g, '/').toLowerCase().split('/')
  for (let i = 0; i < segments.length - 1; i += 1) {
    const segment = segments[i]
    if (segment && segment !== '..' && segment !== '.' && EXCLUDED_DIRECTORY_NAMES.has(segment)) {
      return true
    }
  }
  return false
}

export function isCandidateMarkdownFile(
  fileName: string,
  fullPath: string,
  fromWorkspaceRoot: boolean,
  rootPath?: string
): boolean {
  if (isExcludedMarkdownFileName(fileName) || hasExcludedPathSegment(fullPath, rootPath)) {
    return false
  }
  const lower = fileName.toLowerCase()
  if (WELL_KNOWN_FILE_NAMES.has(lower)) {
    return true
  }
  if (fromWorkspaceRoot || !lower.endsWith('.md')) {
    return false
  }
  const normalizedPath = (rootPath ? relative(resolve(rootPath), resolve(fullPath)) : fullPath)
    .replace(/\\/g, '/')
    .toLowerCase()
  return normalizedPath.includes('/memory/') || normalizedPath.startsWith('memory/')
}
