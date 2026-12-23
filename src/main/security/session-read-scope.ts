// What each session's own guard lets it read, recorded when it launches: a file the host reads because
// a session named it must be one that session could have read itself.
import { realpath } from 'node:fs/promises'
import { basename, dirname, resolve, sep } from 'node:path'
import { githubCredentialFiles } from './github-broker-scope'
import type { GuardSandboxProfile } from './knotport-guard-binary'
import { resolveSandboxSessionScope } from './session-attachment-scope'
import type { WrapAgentSpawnInput } from './universal-agent-sandbox-policy'
import { isSensitiveSecretPath } from './universal-agent-sandbox-roots'

export type SessionReadScope =
  | { kind: 'unrestricted' }
  | { kind: 'roots'; roots: readonly string[]; denied: readonly string[] }

// The guard always lets macOS sessions read these, and they are the host's own. Linux gives a private /tmp.
const MACOS_SHARED_TEMP_ROOTS = ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders']

// The guard's secret files beside its secret folders (crates/knotport-guard DEFAULT_SENSITIVE_HOME_FILES).
const SECRET_HOME_FILES = ['.netrc', '.npmrc', '.git-credentials']

const scopes = new Map<string, SessionReadScope>()

export function recordSessionReadScope(
  sessionId: string | undefined,
  scope: SessionReadScope
): void {
  if (sessionId) {
    scopes.set(sessionId, scope)
  }
}

export function recordedSessionReadScope(sessionId: string): SessionReadScope | undefined {
  return scopes.get(sessionId)
}

export function forgetSessionReadScopesForTests(): void {
  scopes.clear()
}

export function sharedTempReadRoots(platform: NodeJS.Platform = process.platform): string[] {
  return platform === 'darwin' ? [...MACOS_SHARED_TEMP_ROOTS] : []
}

/** The folders a sandboxed launch's policy lets it read at the same paths the host sees. */
export function guardSessionReadScope(policy: {
  platform: NodeJS.Platform
  profile: GuardSandboxProfile
  confinedDir: string | null | undefined
  readableRoots: readonly string[]
  writableRoots: readonly string[]
  botHomeDir: string | null | undefined
  deniedReadPaths: readonly string[]
}): SessionReadScope {
  const roots =
    policy.profile === 'confined-chat'
      ? [policy.confinedDir]
      : [
          ...policy.readableRoots,
          ...policy.writableRoots,
          policy.botHomeDir,
          ...sharedTempReadRoots(policy.platform)
        ]
  return {
    kind: 'roots',
    roots: roots.filter((root): root is string => typeof root === 'string' && root.length > 0),
    denied: [...policy.deniedReadPaths]
  }
}

/** Records what a wrapped launch's session may read: anything unsandboxed, else its policy's roots. */
export function recordLaunchReadScope<
  W extends {
    sandboxed: boolean
    profile: GuardSandboxProfile
    readableRoots: readonly string[]
    writableRoots: readonly string[]
    deniedReadPaths: readonly string[]
  }
>(
  input: {
    sessionId?: string
    platform?: NodeJS.Platform
    cwd?: string
    conversationScopeDir?: string | null
    botHomeDir?: string | null
    actsFor?: 'owner' | 'non_owner'
  },
  wrapped: W
): W {
  const restrictedBotHome = input.actsFor === 'non_owner' ? input.botHomeDir : null
  recordSessionReadScope(
    input.sessionId,
    wrapped.sandboxed
      ? guardSessionReadScope({
          ...wrapped,
          platform: input.platform ?? process.platform,
          confinedDir: input.conversationScopeDir ?? input.cwd ?? null,
          botHomeDir: restrictedBotHome ? null : (input.botHomeDir ?? null),
          deniedReadPaths: restrictedBotHome
            ? [...wrapped.deniedReadPaths, restrictedBotHome]
            : wrapped.deniedReadPaths
        })
      : { kind: 'unrestricted' }
  )
  return wrapped
}

/** A native launch without owner authority: the host attaches files to its replies only from the
 *  folders its guard policy would have granted, whatever paths the reply names. Someone else's turn
 *  gets its own conversation's folder alone. */
export function recordNativeRestrictedReadScope(input: WrapAgentSpawnInput): void {
  if (
    input.actsFor === 'owner' &&
    input.profile !== 'confined-chat' &&
    !input.sessionId?.includes('-confined-')
  ) {
    const env = input.env ?? {}
    const scope = resolveSandboxSessionScope(input, env)
    const given = (paths: readonly (string | null | undefined)[]) =>
      paths.filter((path): path is string => Boolean(path))
    recordSessionReadScope(
      input.sessionId,
      guardSessionReadScope({
        platform: input.platform ?? process.platform,
        profile: input.profile ?? 'workspace-yolo',
        confinedDir: null,
        readableRoots: given([...(input.readableRoots ?? []), scope.sessionAttachmentScopeDir]),
        writableRoots: given([
          input.cwd,
          input.conversationScopeDir,
          input.botScratchDir,
          ...(input.writableRoots ?? [])
        ]),
        botHomeDir: scope.botHomeDir,
        deniedReadPaths: [
          ...(input.deniedReadPaths ?? []),
          ...githubCredentialFiles(process.env),
          ...githubCredentialFiles(env)
        ]
      })
    )
    return
  }
  const folder = input.conversationScopeDir ?? input.cwd
  recordSessionReadScope(input.sessionId, {
    kind: 'roots',
    roots: folder ? [folder] : [],
    denied: []
  })
}

/** A folder or file the guard keeps from every agent. */
export function isGuardSecretPath(candidate: string, home: string): boolean {
  const path = resolve(candidate)
  return (
    isSensitiveSecretPath(path, home) ||
    (dirname(path) === resolve(home) && SECRET_HOME_FILES.includes(basename(path)))
  )
}

function inside(root: string, path: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)
}

async function realOrResolved(path: string): Promise<string[]> {
  const resolved = resolve(path)
  const real = await realpath(resolved).catch(() => resolved)
  return real === resolved ? [resolved] : [resolved, real]
}

/** True when `scope` lets its session read the file at real path `real`. */
export async function sessionScopeAllows(scope: SessionReadScope, real: string): Promise<boolean> {
  if (scope.kind === 'unrestricted') {
    return true
  }
  const denied = (await Promise.all(scope.denied.map(realOrResolved))).flat()
  if (denied.some((root) => inside(root, real))) {
    return false
  }
  const roots = (await Promise.all(scope.roots.map(realOrResolved))).flat()
  return roots.some((root) => inside(root, real))
}
