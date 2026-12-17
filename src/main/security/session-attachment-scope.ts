// Session-scoped read-only attachment projection and bot-home grants for workspace sandboxing.
import { copyFileSync, linkSync, lstatSync, mkdirSync, rmSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  agentSessionAttachmentStoreRoot,
  parseAgentSessionAttachmentStorePath
} from '../native-chat/agent-session-attachments/agent-session-attachment-references'

export const SESSION_ATTACHMENTS_SCOPE_DIR_NAME = 'agent-session-attachments-scope'

const SAFE_SCOPE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/

export function isSafeSessionScopeId(sessionId: string | null | undefined): sessionId is string {
  if (typeof sessionId !== 'string') {
    return false
  }
  const trimmed = sessionId.trim()
  return (
    trimmed.length > 0 &&
    trimmed === sessionId &&
    trimmed !== '.' &&
    trimmed !== '..' &&
    SAFE_SCOPE_ID_RE.test(trimmed)
  )
}

export function resolveSessionAttachmentScopeDir(
  stateDirectory: string | null | undefined,
  sessionId: string | null | undefined
): string | null {
  const trimmedDir = stateDirectory?.trim()
  if (!trimmedDir || !isAbsolute(trimmedDir) || !isSafeSessionScopeId(sessionId)) {
    return null
  }
  return join(resolve(trimmedDir), SESSION_ATTACHMENTS_SCOPE_DIR_NAME, sessionId)
}

/** Creates `<userData>/agent-session-attachments-scope/<sessionId>` (0700) before Seatbelt spawn. */
export function ensureSessionAttachmentScopeDir(
  stateDirectory: string | null | undefined,
  sessionId: string | null | undefined
): string | null {
  const dir = resolveSessionAttachmentScopeDir(stateDirectory, sessionId)
  if (!dir) {
    return null
  }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return dir
  } catch {
    return null
  }
}

/** Resolves the session-scoped read-only attachment directory and single-bot home dir for Seatbelt. */
export function resolveSandboxSessionScope(
  input: {
    sessionId?: string | null
    botHomeDir?: string | null
    cwd?: string | null
    actsFor?: 'owner' | 'non_owner'
  },
  baseEnv: Readonly<Record<string, string | undefined>>
): { sessionAttachmentScopeDir: string | null; botHomeDir: string | null } {
  const effectiveSessionId = input.sessionId ?? baseEnv.KNOTPORT_SESSION_ID
  const stateDir = defaultStateDirectory(baseEnv)
  return {
    sessionAttachmentScopeDir: resolveSessionAttachmentScopeDir(stateDir, effectiveSessionId),
    botHomeDir: input.actsFor === 'non_owner' ? null : (input.botHomeDir ?? null)
  }
}

function defaultStateDirectory(env?: Readonly<Record<string, string | undefined>>): string | null {
  const envDir =
    env?.KNOTPORT_USER_DATA_PATH ??
    env?.KNOTPORT_USER_DATA ??
    process.env.KNOTPORT_USER_DATA_PATH ??
    process.env.KNOTPORT_USER_DATA
  if (envDir?.trim()) {
    return envDir.trim()
  }
  return hasAppEnvironment() ? getAppEnvironment().getPath('userData') : null
}

/** Projects one attachment inside `<stateDir>/agent-session-attachments/<uuid>/<name>` into the
 *  owning session's read-only scope directory via hardlink (real inode, no symlink escape). */
export function materializeSessionScopedAttachmentPath(
  sessionId: string | null | undefined,
  candidatePath: string,
  stateDirectory: string | null = defaultStateDirectory()
): string {
  if (!stateDirectory || !isSafeSessionScopeId(sessionId) || !isAbsolute(candidatePath)) {
    return candidatePath
  }
  const storeRoot = agentSessionAttachmentStoreRoot(stateDirectory)
  const parsed = parseAgentSessionAttachmentStorePath(storeRoot, candidatePath)
  if (!parsed) {
    return candidatePath
  }
  let sourceStat: ReturnType<typeof lstatSync>
  try {
    sourceStat = lstatSync(candidatePath)
    if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) {
      return candidatePath
    }
  } catch {
    return candidatePath
  }
  const scopeRoot = ensureSessionAttachmentScopeDir(stateDirectory, sessionId)
  if (!scopeRoot) {
    return candidatePath
  }
  const uploadDir = join(scopeRoot, parsed.uploadId)
  const targetPath = join(uploadDir, parsed.name)
  try {
    mkdirSync(uploadDir, { recursive: true, mode: 0o700 })
    try {
      const existing = lstatSync(targetPath)
      if (existing.isFile() && existing.ino === sourceStat.ino && existing.dev === sourceStat.dev) {
        return targetPath
      }
      rmSync(targetPath, { force: true })
    } catch {
      // Target does not exist yet.
    }
    try {
      linkSync(candidatePath, targetPath)
    } catch (linkError) {
      const code = (linkError as NodeJS.ErrnoException)?.code
      if (code === 'EXDEV' || code === 'EPERM' || code === 'EACCES') {
        copyFileSync(candidatePath, targetPath)
      } else if (code !== 'EEXIST') {
        throw linkError
      }
    }
    return targetPath
  } catch {
    return candidatePath
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function rewriteTextAttachmentPaths(
  text: string,
  sessionId: string,
  stateDirectory: string
): string {
  const storeRoot = resolve(agentSessionAttachmentStoreRoot(stateDirectory))
  if (!text.includes(storeRoot)) {
    return text
  }
  const rootRe = escapeRegExp(storeRoot)
  const uuidRe = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
  // Match quoted paths (which may contain spaces in filenames) before unquoted tokens.
  const pattern = new RegExp(
    `(["'])(${rootRe}/${uuidRe}/[^"'\\r\\n]+)\\1|(${rootRe}/${uuidRe}/[^\\s"'\\])>,]+)`,
    'gi'
  )
  return text.replace(
    pattern,
    (
      _full,
      quote: string | undefined,
      quotedPath: string | undefined,
      barePath: string | undefined
    ) =>
      quotedPath
        ? `${quote}${materializeSessionScopedAttachmentPath(sessionId, quotedPath, stateDirectory)}${quote}`
        : materializeSessionScopedAttachmentPath(sessionId, barePath ?? '', stateDirectory)
  )
}

/** Returns a provider-bound copy of `body` with staged attachment paths projected into `sessionId`'s
 *  isolated scope directory so Seatbelt allows only the owning session to read them. */
export function scopeMessageAttachmentsForSession(
  sessionId: string | null | undefined,
  body: AgentJournalMessageItem,
  stateDirectory: string | null = defaultStateDirectory()
): AgentJournalMessageItem {
  if (!stateDirectory || !isSafeSessionScopeId(sessionId)) {
    return body
  }
  let changed = false
  const nextBlocks = body.blocks.map((block) => {
    if (block.type === 'image-ref' && block.path) {
      const scoped = materializeSessionScopedAttachmentPath(sessionId, block.path, stateDirectory)
      if (scoped !== block.path) {
        changed = true
        return { ...block, path: scoped }
      }
      return block
    }
    if (block.type === 'text' && block.text.length > 0) {
      const rewritten = rewriteTextAttachmentPaths(block.text, sessionId, stateDirectory)
      if (rewritten !== block.text) {
        changed = true
        return { ...block, text: rewritten }
      }
      return block
    }
    return block
  })
  return changed ? { ...body, blocks: nextBlocks } : body
}
