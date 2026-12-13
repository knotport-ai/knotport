// Reads published shared-server session caller identity files with instance-scope recovery.
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV,
  SHARED_TOOL_PROCESS_BOT_FIELD,
  SHARED_TOOL_PROCESS_SESSION_FILES,
  SHARED_TOOL_PROCESS_SESSION_ID_PATTERN,
  sharedToolProcessInstanceKey
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { RuntimeClientError } from './connection/types'

const SESSION_ID_RE = new RegExp(`^${SHARED_TOOL_PROCESS_SESSION_ID_PATTERN}$`)
const SCOPE_DIR_RE = /^[0-9a-f]{16}$/

function scopeHash(instanceKey: string): string {
  return createHash('sha256').update(instanceKey).digest('hex').slice(0, 16)
}

function errnoCode(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** Recovers the originating profile's userDataPath from KNOTPORT_CLI_BIN_DIR / KNOTPORT_CLI_COMMAND
 *  when a different Knotport CLI launcher on PATH overwrote KNOTPORT_USER_DATA_PATH. */
function deriveUserDataPathFromCliEnv(env: NodeJS.ProcessEnv): string | null {
  const binDirCandidates: string[] = []
  const cliBinDir = env.KNOTPORT_CLI_BIN_DIR?.trim()
  if (cliBinDir) {
    binDirCandidates.push(cliBinDir)
  }
  const cliCmd = env.KNOTPORT_CLI_COMMAND?.trim()
  if (cliCmd) {
    binDirCandidates.push(dirname(cliCmd))
  }
  for (const binDir of binDirCandidates) {
    if (basename(binDir) === 'bin' && basename(dirname(binDir)) === 'cli') {
      const profileDir = dirname(dirname(binDir))
      if (profileDir && profileDir !== binDir) {
        return profileDir
      }
    }
  }
  return null
}

/** Reads the published session file for a shared-server provider that stores its token on disk.
 *  Always fails closed on missing id, sandbox EPERM/EACCES, absent file, or corrupt record. */
export async function readRequiredSharedProviderSession(
  env: NodeJS.ProcessEnv,
  provider: string
): Promise<{ token: string; record: Record<string, unknown> } | null> {
  const place = SHARED_TOOL_PROCESS_SESSION_FILES.find(
    (entry) => entry.readsTokenFromFile && entry.provider === provider
  )
  if (!place) {
    return null
  }
  const home = env[place.homeEnv]?.trim() || join(homedir(), ...place.defaultHome.split('/'))
  const sessionId = place.sessionIdEnvs.map((name) => env[name]?.trim()).find(Boolean)
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) {
    throw new RuntimeClientError(
      'session_tool_caller_missing',
      'Knotport could not identify which shared chat session ran this command (missing session id), so it ran nothing.'
    )
  }
  const baseDir = join(home, place.dir)
  const instanceKey = sharedToolProcessInstanceKey(env)
  const primaryScope = instanceKey ? scopeHash(instanceKey) : null
  const cliProfilePath = deriveUserDataPathFromCliEnv(env)
  const cliScope = cliProfilePath ? scopeHash(cliProfilePath) : null
  const triedScopes = new Set<string>()
  const candidates: string[] = []
  if (primaryScope) {
    triedScopes.add(primaryScope)
    candidates.push(join(baseDir, primaryScope, `${sessionId}.json`))
  }
  if (cliScope && !triedScopes.has(cliScope)) {
    triedScopes.add(cliScope)
    candidates.push(join(baseDir, cliScope, `${sessionId}.json`))
  }
  candidates.push(join(baseDir, `${sessionId}.json`))

  const readCandidate = async (path: string): Promise<string | null> => {
    try {
      return await readFile(path, 'utf-8')
    } catch (error: unknown) {
      const code = errnoCode(error)
      if (code === 'EPERM' || code === 'EACCES') {
        throw new RuntimeClientError(
          'session_tool_caller_unreadable',
          `Knotport could not read this session's caller identity file (${code}, likely blocked by the agent sandbox), so it ran nothing. Re-run with BypassSandbox: true or outside the sandbox.`
        )
      }
      return null
    }
  }

  let raw: string | null = null
  for (const path of candidates) {
    raw = await readCandidate(path)
    if (raw !== null) {
      break
    }
  }

  // Fallback when another Knotport launcher on PATH clobbered KNOTPORT_USER_DATA_PATH.
  if (raw === null) {
    const entries = await readdir(baseDir, { withFileTypes: true }).catch((error: unknown) => {
      const code = errnoCode(error)
      if (code === 'EPERM' || code === 'EACCES') {
        throw new RuntimeClientError(
          'session_tool_caller_unreadable',
          `Knotport could not read this session's caller identity directory (${code}, likely blocked by the agent sandbox), so it ran nothing. Re-run with BypassSandbox: true or outside the sandbox.`
        )
      }
      return null
    })
    if (entries) {
      const matches: { raw: string; parsed: Record<string, unknown> | null }[] = []
      for (const entry of entries) {
        if (!entry.isDirectory() || !SCOPE_DIR_RE.test(entry.name) || triedScopes.has(entry.name)) {
          continue
        }
        const hit = await readCandidate(join(baseDir, entry.name, `${sessionId}.json`))
        if (hit !== null) {
          const parsed = safeJson(hit)
          matches.push({ raw: hit, parsed: isRecord(parsed) ? parsed : null })
        }
      }
      if (matches.length === 1) {
        raw = matches[0]!.raw
      } else if (matches.length > 1) {
        const expectedCli = env.KNOTPORT_CLI_COMMAND?.trim()
        const cliMatches = expectedCli
          ? matches.filter((m) => m.parsed?.KNOTPORT_CLI_COMMAND === expectedCli)
          : []
        if (cliMatches.length === 1) {
          raw = cliMatches[0]!.raw
        }
      }
    }
  }

  if (raw === null) {
    throw new RuntimeClientError(
      'session_tool_caller_missing',
      'This command ran inside a shared Knotport chat without a readable session identity file (the chat may have ended), so it ran nothing. Start a new chat and try again.'
    )
  }
  const published = safeJson(raw)
  if (!isRecord(published)) {
    throw new RuntimeClientError(
      'session_tool_caller_missing',
      "This command's Knotport session identity file was unreadable, so it ran nothing. Start a new chat and try again."
    )
  }
  const fileToken = readNonEmptyString(published[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV])
  if (!fileToken) {
    throw new RuntimeClientError(
      'session_tool_caller_missing',
      published[SHARED_TOOL_PROCESS_BOT_FIELD] === '1'
        ? "This bot's tool ran without its Knotport identity (its chat closed, or Knotport's plugin stopped serving it), so it ran nothing. Start a new chat with the bot."
        : "This command's shared chat session has ended in Knotport, so it ran nothing. Start a new chat and try again."
    )
  }
  return { token: fileToken, record: published }
}
