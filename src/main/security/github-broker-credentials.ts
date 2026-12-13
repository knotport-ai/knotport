import { runProcess } from '@knotport/process-host'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { ghExecFileAsync } from '../git/command-runner/hosted-cli/gh-exec-file'
import { resolveGhAccountToken, stripAmbientGhTokenEnv } from '../github/accounts/gh-account-token'
import type { GitHubBrokerPrincipal } from './github-broker-auth'
import type { SessionGitHubCapability } from './session-capability-token'

export const GITHUB_BROKER_CREDENTIAL_UNAVAILABLE = 'The host GitHub account is unavailable'

const CREDENTIAL_CACHE_MAX = 128
const CREDENTIAL_CACHE_TTL_MS = 5 * 60_000
const credentials = new Map<string, { expires: number; result: Promise<string> }>()

export async function githubBrokerCredential(
  principal: GitHubBrokerPrincipal,
  forGit = false
): Promise<string> {
  try {
    return await cachedCredential(principal, 'gh', () => lookupGhCredential(principal.github))
  } catch {
    if (forGit && !principal.github.account && process.platform === 'darwin') {
      return await cachedCredential(principal, 'git', () =>
        lookupKeychainCredential(principal.github)
      )
    }
    throw new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
  }
}

export function invalidateGithubBrokerCredential(principal: GitHubBrokerPrincipal): void {
  credentials.delete(`${principal.tokenId}:gh`)
  credentials.delete(`${principal.tokenId}:git`)
}

export function readCachedGithubBrokerCredential(
  principal: GitHubBrokerPrincipal
): Promise<string> | undefined {
  const cached = credentials.get(`${principal.tokenId}:gh`)
  return cached && cached.expires > Date.now() ? cached.result : undefined
}

function cachedCredential(
  principal: GitHubBrokerPrincipal,
  kind: 'gh' | 'git',
  load: () => Promise<string>
): Promise<string> {
  const key = `${principal.tokenId}:${kind}`
  const now = Date.now()
  const previous = credentials.get(key)
  if (previous && previous.expires > now) {
    return previous.result
  }
  for (const [entry, value] of credentials) {
    if (value.expires <= now || credentials.size >= CREDENTIAL_CACHE_MAX) {
      credentials.delete(entry)
    }
  }
  const result = load().catch((error: unknown) => {
    if (credentials.get(key)?.result === result) {
      credentials.delete(key)
    }
    throw error
  })
  credentials.set(key, {
    expires: Math.min(principal.expiresAt, now + CREDENTIAL_CACHE_TTL_MS),
    result
  })
  return result
}

async function lookupGhCredential(scope: SessionGitHubCapability): Promise<string> {
  if (scope.account) {
    return await resolveGhAccountToken(
      { host: 'github.com', user: scope.account },
      { cwd: homedir() }
    )
  }
  return await githubBrokerActiveCredential()
}

export async function githubBrokerActiveCredential(): Promise<string> {
  const cwd = homedir()
  try {
    const result = await ghExecFileAsync(['auth', 'token', '--hostname', 'github.com'], {
      cwd,
      env: { ...stripAmbientGhTokenEnv(process.env), GH_PROMPT_DISABLED: '1' },
      timeout: 5000
    })
    const token = result.stdout.trim()
    if (token && !/\s/.test(token)) {
      return token
    }
  } catch {
    // Neither a child failure nor its captured output should leave the broker.
  }

  throw new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
}

async function lookupKeychainCredential(scope: SessionGitHubCapability): Promise<string> {
  const cwd = homedir()
  try {
    const env = { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', HOME: cwd }
    const git = await runProcess({
      program: 'git',
      args: ['--exec-path'],
      cwd,
      env,
      timeoutMs: 5000
    })
    const execPath = git.stdout.toString().trim()
    if (git.code === 0 && isAbsolute(execPath)) {
      const result = await runProcess({
        program: join(execPath, 'git-credential-osxkeychain'),
        args: ['get'],
        input: `protocol=https\nhost=github.com\npath=${scope.repository}.git\n\n`,
        cwd,
        env,
        timeoutMs: 5000
      })
      const token = /^password=([^\s]+)$/m.exec(result.stdout.toString())?.[1]
      if (result.code === 0 && token) {
        return token
      }
    }
  } catch {
    // Keychain failures and cancellation use the same credential-unavailable path.
  }
  throw new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
}
