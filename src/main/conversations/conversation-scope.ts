// Per-conversation scoped workspace & memory directory provisioning for People 1:1 DMs and unified groups.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type {
  ConversationScopeInfo,
  ConversationScopeKind
} from '../../shared/conversations/conversation-scope-types'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import type { BotsRootPaths } from '../bots/bot-home'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import type { AccountId } from '../../shared/conversations/people'

const MACHINE_DATA_ROOT = /^\.knotport-[a-f0-9]{8}$/u
const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/u
const MAX_SCOPE_SEGMENT_LEN = 96
const DEFAULT_MAX_MEMORY_CHARS = 6_000

export const CONVERSATION_MEMORY_SEED_INTRO =
  'Conversation-scoped memory for this chat. Store decisions, preferences, and context specific to this conversation here; put topic notes in `memory/<topic>.md` and your own files in `files/`.'

export function buildConversationMemorySeed(title?: string): string {
  const heading = title?.trim() ? `# Memory — ${title.trim()}` : '# Memory'
  return `${heading}\n\n${CONVERSATION_MEMORY_SEED_INTRO}\n`
}

function currentScopeRootPaths(): BotsRootPaths {
  return {
    userData: getCanonicalUserDataPath(),
    appData: getAppEnvironment().getPath('appData'),
    home: homedir(),
    xdgDataHome: process.env.XDG_DATA_HOME || undefined
  }
}

/** Where each conversation keeps the files everyone who may use its bots works on. */
export function conversationSharedFoldersRoot(): string {
  return join(homedir(), '.knotport', 'shared-sandboxes')
}

/**
 * Matches `botsRootFolder()`: standard profiles store scoped chat folders under
 * `~/.knotport/conversations`, while isolated dev/preview/test `userData` profiles stay
 * strictly inside `<userData>/conversations` and never touch `~/.knotport`.
 */
export function conversationScopesRootFolder(
  paths: BotsRootPaths = currentScopeRootPaths()
): string {
  const comparable = (path: string) => normalizeRuntimePathForComparison(path).toLowerCase()
  const userData = comparable(paths.userData)
  const standardProfiles = [
    join(paths.appData, 'knotport'),
    join(paths.appData, 'knotport-dev'),
    join(paths.home, '.knotport'),
    ...(paths.xdgDataHome ? [join(paths.xdgDataHome, 'Knotport')] : [])
  ].map(comparable)
  const machineDataRoot =
    comparable(dirname(paths.userData)) === comparable(paths.home) &&
    MACHINE_DATA_ROOT.test(basename(userData))
  return standardProfiles.includes(userData) || machineDataRoot
    ? join(paths.home, '.knotport', 'conversations')
    : join(paths.userData, 'conversations')
}

export function sanitizeConversationScopeId(rawId: string): string {
  const trimmed = rawId.trim()
  if (
    trimmed.length > 0 &&
    trimmed.length <= MAX_SCOPE_SEGMENT_LEN &&
    trimmed !== '.' &&
    trimmed !== '..' &&
    !trimmed.includes('..') &&
    SAFE_SEGMENT_RE.test(trimmed)
  ) {
    return trimmed
  }
  const prefix = trimmed
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  const digest = createHash('sha256')
    .update(trimmed || 'empty', 'utf8')
    .digest('hex')
    .slice(0, 16)
  return prefix ? `${prefix}-${digest}` : `scope-${digest}`
}

/** Holds a Project's shared consensus, beside the scoped chat folders. */
export function projectConsensusScopeFolder(
  projectId: string,
  root: string = conversationScopesRootFolder()
): string {
  return join(root, `project-${sanitizeConversationScopeId(projectId)}`)
}

export function conversationScopeFolderName(kind: ConversationScopeKind, scopeId: string): string {
  return `${kind}-${sanitizeConversationScopeId(scopeId)}`
}

export function conversationScopeFolder(
  kind: ConversationScopeKind,
  scopeId: string,
  root: string = conversationScopesRootFolder()
): string {
  return join(root, conversationScopeFolderName(kind, scopeId))
}

export async function ensureConversationScope(args: {
  kind: ConversationScopeKind
  scopeId: string
  title?: string
  root?: string
}): Promise<ConversationScopeInfo> {
  const scopeKey = conversationScopeFolderName(args.kind, args.scopeId)
  const scopeDir = join(args.root ?? conversationScopesRootFolder(), scopeKey)
  const memoryDir = join(scopeDir, 'memory')
  const filesDir = join(scopeDir, 'files')
  const memoryFilePath = join(scopeDir, 'MEMORY.md')

  await mkdir(memoryDir, { recursive: true })
  await mkdir(filesDir, { recursive: true })

  try {
    await writeFile(memoryFilePath, buildConversationMemorySeed(args.title), {
      encoding: 'utf8',
      flag: 'wx'
    })
  } catch (error) {
    if (errnoCodeOrUnknown(error) !== 'EEXIST') {
      throw error
    }
  }

  return {
    scopeKey,
    scopeDir,
    memoryFilePath,
    memoryDir,
    filesDir
  }
}

export function ensureAccountConversationScope(
  accountId: AccountId,
  scope: { kind: ConversationScopeKind; scopeId: string; title?: string }
): Promise<ConversationScopeInfo> {
  const account = createHash('sha256').update(accountId).digest('hex')
  return ensureConversationScope({
    ...scope,
    root: join(conversationScopesRootFolder(), 'accounts', account)
  })
}

export async function readConversationScopeMemory(
  memoryFilePath: string,
  maxChars: number = DEFAULT_MAX_MEMORY_CHARS
): Promise<string | null> {
  const raw = await readFile(memoryFilePath, 'utf8').catch(() => null)
  if (!raw) {
    return null
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  if (trimmed.length <= maxChars) {
    return trimmed
  }
  return `${trimmed.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`
}
