import { fileStatSignature } from '../../filesystem/file-stat-signature'
import {
  existsSync,
  lstatSync,
  readdirSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync
} from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { resolveClaudeGlobalConfigFile } from '../../claude/configuration/claude-folder-trust-file'
import { execSecurityCommand } from '../../macos-keychain/generic-password'
import { describeClaudeProfile, readClaudeProfileObject } from '../profiles/claude-profile-paths'
import { claudeConfigDirSpellings, claudeKeychainService } from '../runtime-auth/keychain'
import {
  claudeFolderAccountScope,
  inferClaudePlanType,
  type ClaudeFolderUsageScope
} from './claude-folder-usage-scope'

export { claudeFolderAccountScope, type ClaudeFolderUsageScope }

export type ClaudeFolderLogin = {
  email: string
  organizationUuid: string | null
  organizationName: string | null
}

const text = lazyZodSchema(() =>
  z
    .string()
    .transform((value) => value.trim() || null)
    .nullish()
    .catch(null)
)
const oauthAccount = lazyZodSchema(() =>
  z.object({
    emailAddress: text,
    organizationUuid: text,
    organizationName: text,
    planDisplayName: text,
    organizationType: text,
    organizationRateLimitTier: text,
    userRateLimitTier: text
  })
)

export function claudeStateFile(
  configDir: string | undefined,
  userHome = homedir(),
  exists: (path: string) => boolean = existsSync
): string {
  return locateClaudeStateFile(configDir, userHome, exists)
}

function locateClaudeStateFile(
  configDir: string | undefined,
  userHome: string,
  exists: (path: string) => boolean
) {
  return resolveClaudeGlobalConfigFile({
    env: { CLAUDE_CONFIG_DIR: configDir },
    homeDir: userHome,
    style: process.platform === 'win32' ? 'win32' : 'posix',
    exists
  })
}

/** Same file as claudeStateFile, without blocking main on the legacy-file check. */
export async function claudeStateFileAsync(
  configDir: string | undefined,
  userHome = homedir()
): Promise<string> {
  const legacy = locateClaudeStateFile(configDir, userHome, () => true)
  return (await stat(legacy).catch(() => null))
    ? legacy
    : locateClaudeStateFile(configDir, userHome, () => false)
}

// Cache large, frequently rewritten state files across account-list refreshes.
const logins = new Map<
  string,
  { signature: string; readAt: number; login: ClaudeFolderLogin | null; planType: string | null }
>()
const loginObservations = new Map<string, { generation: number; readers: number }>()
let loginObservationSequence = 0

/** Missing organization IDs permit an email-only match. */
export function isSameClaudeLogin(
  left: { email: string; organizationUuid?: string | null },
  right: { email: string; organizationUuid?: string | null }
): boolean {
  return (
    left.email.trim().toLowerCase() === right.email.trim().toLowerCase() &&
    (!left.organizationUuid ||
      !right.organizationUuid ||
      left.organizationUuid === right.organizationUuid)
  )
}

function parseClaudeStateAccount(state: Record<string, unknown>): {
  login: ClaudeFolderLogin | null
  planType: string | null
} {
  const parsed = oauthAccount.safeParse(state.oauthAccount)
  const email = parsed.success ? parsed.data.emailAddress : null
  if (!parsed.success || !email) {
    return { login: null, planType: null }
  }
  return {
    login: {
      email,
      organizationUuid: parsed.data.organizationUuid ?? null,
      organizationName: parsed.data.organizationName ?? null
    },
    planType: inferClaudePlanType(parsed.data)
  }
}

export function claudeStateLogin(state: Record<string, unknown>): ClaudeFolderLogin | null {
  return parseClaudeStateAccount(state).login
}

/** `maxAgeMs` also skips stat calls while the cached login is fresh. */
export function readClaudeFolderLogin(stateFile: string, maxAgeMs = 0): ClaudeFolderLogin | null {
  const recent = logins.get(stateFile)
  if (recent && Date.now() - recent.readAt < maxAgeMs) {
    return recent.login
  }
  const observation = loginObservations.get(stateFile)
  if (observation) {
    observation.generation = ++loginObservationSequence
  }
  pendingLogins.delete(stateFile)
  let signature: string
  try {
    signature = fileStatSignature(statSync(stateFile, { bigint: true }))
  } catch {
    logins.delete(stateFile)
    return null
  }
  if (recent?.signature === signature) {
    recent.readAt = Date.now()
    return recent.login
  }
  const read = readClaudeProfileObject(stateFile)
  const parsed =
    read.kind === 'present' ? parseClaudeStateAccount(read.value) : { login: null, planType: null }
  logins.set(stateFile, { signature, readAt: Date.now(), ...parsed })
  return parsed.login
}

/** Pure in-memory read of cached non-secret scope and plan tier for an already-read folder. */
export function peekClaudeFolderUsageScope(stateFile: string): ClaudeFolderUsageScope | undefined {
  const cached = logins.get(stateFile)
  if (!cached) {
    return undefined
  }
  return {
    accountScope: claudeFolderAccountScope(cached.login),
    planType: cached.planType
  }
}

// Concurrent chat reads of one state-file revision share a single read and parse.
const pendingLogins = new Map<
  string,
  {
    signature: string
    generation: number
    entry: Promise<{ login: ClaudeFolderLogin | null; planType: string | null }>
  }
>()

async function readObservedFolderEntryAsync(
  stateFile: string
): Promise<{ login: ClaudeFolderLogin | null; planType: string | null }> {
  const observation = loginObservations.get(stateFile) ?? { generation: 0, readers: 0 }
  loginObservations.set(stateFile, observation)
  observation.readers += 1
  try {
    return await readObservedEntry(stateFile, observation, ++loginObservationSequence)
  } finally {
    observation.readers -= 1
    if (observation.readers === 0) {
      loginObservations.delete(stateFile)
    }
  }
}

/** Avoid blocking main on state files across WSL shares. */
export async function readClaudeFolderLoginAsync(
  stateFile: string
): Promise<ClaudeFolderLogin | null> {
  return (await readObservedFolderEntryAsync(stateFile)).login
}

/** Non-blocking account scope hash and plan tier for scoping cached live Claude usage. */
export async function readClaudeFolderUsageScopeAsync(
  stateFile: string
): Promise<ClaudeFolderUsageScope> {
  const { login, planType } = await readObservedFolderEntryAsync(stateFile)
  return {
    accountScope: claudeFolderAccountScope(login),
    planType
  }
}

async function readObservedEntry(
  stateFile: string,
  observation: { generation: number; readers: number },
  generation: number
): Promise<{ login: ClaudeFolderLogin | null; planType: string | null }> {
  const current = await stat(stateFile, { bigint: true }).catch(() => null)
  if (observation.generation > generation) {
    const pending = pendingLogins.get(stateFile)
    if (pending) {
      return await pending.entry
    }
    const cached = logins.get(stateFile)
    return cached
      ? { login: cached.login, planType: cached.planType }
      : { login: null, planType: null }
  }
  observation.generation = generation
  if (!current) {
    logins.delete(stateFile)
    pendingLogins.delete(stateFile)
    return { login: null, planType: null }
  }
  const signature = fileStatSignature(current)
  const recent = logins.get(stateFile)
  if (recent?.signature === signature) {
    pendingLogins.delete(stateFile)
    return { login: recent.login, planType: recent.planType }
  }
  const pending = pendingLogins.get(stateFile)
  if (pending?.signature === signature) {
    pending.generation = generation
    return await pending.entry
  }
  const read = { signature, generation, entry: readStateAccount(stateFile) }
  pendingLogins.set(stateFile, read)
  const parsed = await read.entry
  // A read superseded by a newer revision (or a deleted file) must not repopulate the cache.
  if (observation.generation === read.generation && pendingLogins.get(stateFile) === read) {
    pendingLogins.delete(stateFile)
    logins.set(stateFile, { signature: read.signature, readAt: Date.now(), ...parsed })
  }
  return parsed
}

async function readStateAccount(
  stateFile: string
): Promise<{ login: ClaudeFolderLogin | null; planType: string | null }> {
  try {
    const state: unknown = JSON.parse(await readFile(stateFile, 'utf8'))
    if (state && typeof state === 'object' && !Array.isArray(state)) {
      return parseClaudeStateAccount(Object.fromEntries(Object.entries(state)))
    }
  } catch {
    // Treat unreadable state as signed out.
  }
  return { login: null, planType: null }
}

/** Removes current profiles only; legacy `claude-accounts/` folders stay untouched. */
export async function removeClaudeAccountFolder(
  dataRoot: string,
  accountId: string
): Promise<void> {
  const { home } = describeClaudeProfile(dataRoot, accountId, {
    executionHostId: 'local',
    runtime: 'host'
  })
  if (process.platform === 'darwin') {
    for (const spelling of await claudeConfigDirSpellings(home, homedir())) {
      // Each delete removes only one Keychain item for this service.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const deleted = await execSecurityCommand([
          'delete-generic-password',
          '-s',
          claudeKeychainService(spelling)
        ]).then(
          () => true,
          () => false
        )
        if (!deleted) {
          break
        }
      }
    }
  }
  const folder = dirname(home)
  unlinkLinks(folder)
  rmSync(folder, { recursive: true, force: true })
}

// Unlink shared history before recursive deletion can follow Windows junctions.
function unlinkLinks(dir: string): void {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    const path = join(dir, name)
    // Entries may vanish after listing.
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) {
      continue
    }
    if (stat.isSymbolicLink()) {
      try {
        unlinkSync(path)
      } catch {
        // A Windows directory link is removed as a directory.
        rmdirSync(path)
      }
    } else if (stat.isDirectory()) {
      unlinkLinks(path)
    }
  }
}
