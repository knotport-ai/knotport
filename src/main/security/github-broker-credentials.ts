import { runProcess } from '@knotport/process-host'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { GitHubBrokerPrincipal } from './github-broker-auth'
import { githubCliConfigFingerprint } from './github-broker-cli-config'
import {
  GITHUB_BROKER_CREDENTIAL_UNAVAILABLE,
  GitHubBrokerCredentialError,
  lookupGhCredential
} from './github-broker-cli-credential'

export { GITHUB_BROKER_CREDENTIAL_UNAVAILABLE } from './github-broker-cli-credential'

type CredentialPrincipal = Pick<GitHubBrokerPrincipal, 'tokenId' | 'expiresAt'> & {
  github: { account?: string; repository?: string }
}

const CREDENTIAL_CACHE_MAX = 128
const CREDENTIAL_CACHE_TTL_MS = 5 * 60_000
export type GitHubBrokerCredential = {
  value: string
  isCurrent: () => Promise<boolean>
  invalidate: () => void
}

export async function* currentGithubReadChunks(
  source: AsyncIterable<Uint8Array>,
  isCurrent: () => Promise<boolean>
): AsyncGenerator<Uint8Array> {
  for await (const chunk of source) {
    if (!(await isCurrent())) {
      throw new Error('GitHub authorization changed during the exchange')
    }
    yield chunk
  }
}

type CachedCredential = {
  expires: number
  invalidated: boolean
  reading?: CredentialReading
  result: Promise<GitHubBrokerCredential>
}

type CredentialReading = { value: string; isCurrent: () => boolean }
type CredentialIdentity = { digest: string }
type CredentialSource = {
  started: number
  observed: number
  generation: number
  identity?: CredentialIdentity
}

const credentials = new Map<string, CachedCredential>()
type GhAuthState = { fingerprint: string | undefined; sources: Map<string, CredentialSource> }
let observedAuth: GhAuthState = { fingerprint: undefined, sources: new Map() }

export async function githubBrokerCredential(
  principal: CredentialPrincipal,
  forGit = false
): Promise<GitHubBrokerCredential> {
  const { account, repository } = principal.github
  const state = await ghAuthState()
  const read = credentialLookup(state, cliSourceKey(account), () => lookupGhCredential(account))
  let credential: GitHubBrokerCredential
  try {
    credential = state.fingerprint
      ? await cachedCredential(principal, state, read)
      : await uncachedCredential(read)
  } catch (error) {
    if (
      forGit &&
      account === undefined &&
      repository &&
      process.platform === 'darwin' &&
      (await ghAuthState()) === state
    ) {
      return await uncachedCredential(
        credentialLookup(state, `git:${repository}`, () => lookupKeychainCredential(repository))
      )
    }
    throw error instanceof GitHubBrokerCredentialError
      ? error
      : new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
  }
  return credential
}

async function ghAuthState(): Promise<GhAuthState> {
  const fingerprint = await githubCliConfigFingerprint()
  if (observedAuth.fingerprint !== fingerprint) {
    // Even if the original file comes back, credentials from before the gap are retired.
    observedAuth = { fingerprint, sources: new Map() }
    credentials.clear()
  }
  return observedAuth
}

function credentialLookup(
  state: GhAuthState,
  key: string,
  load: () => Promise<string>
): () => Promise<CredentialReading> {
  return async () => {
    if (state !== observedAuth) {
      throw new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
    }
    let source = state.sources.get(key)
    if (!source) {
      if (state.sources.size >= CREDENTIAL_CACHE_MAX) {
        const oldest = state.sources.keys().next().value
        if (oldest !== undefined) {
          state.sources.delete(oldest)
        }
      }
      source = { started: 0, observed: 0, generation: 0 }
      state.sources.set(key, source)
    }
    const started = ++source.started
    const generation = source.generation
    const hadIdentity = Boolean(source.identity)
    let failure: GitHubBrokerCredentialError | undefined
    const value = await load().catch((error: unknown) => {
      if (error instanceof GitHubBrokerCredentialError) {
        failure = error
      }
      return undefined
    })
    if (
      (await ghAuthState()) !== state ||
      observedAuth !== state ||
      state.sources.get(key) !== source
    ) {
      throw new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
    }
    const digest = value && createHash('sha256').update(value).digest('hex')
    let identity = source.identity
    const matches = identity?.digest === digest
    // Concurrent cold lookups can agree on the first value of a previously unknown source.
    const sameGeneration =
      source.generation === generation || (!hadIdentity && source.generation === generation + 1)
    if (started < source.observed && (!matches || !sameGeneration)) {
      throw new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
    }
    if (!matches) {
      identity = digest ? { digest } : undefined
      source.identity = identity
      source.generation++
      for (const [cacheKey, cached] of credentials) {
        if (cached.reading && !cached.reading.isCurrent()) {
          credentials.delete(cacheKey)
        }
      }
    }
    source.observed = Math.max(started, source.observed)
    if (!value || !identity) {
      throw failure ?? new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
    }
    return {
      value,
      isCurrent: () =>
        observedAuth === state && state.sources.get(key) === source && source.identity === identity
    }
  }
}

function credentialKey(principal: CredentialPrincipal): string {
  return `${principal.tokenId}\0${cliSourceKey(principal.github.account)}`
}

function cliSourceKey(account: string | undefined): string {
  return account === undefined ? 'gh:active' : `gh:account:${account}`
}

export async function readCachedGithubBrokerCredential(
  principal: GitHubBrokerPrincipal
): Promise<GitHubBrokerCredential | undefined> {
  const state = await ghAuthState()
  const key = credentialKey(principal)
  const cached = state === observedAuth && state.fingerprint && credentials.get(key)
  if (cached && cached.expires > Date.now()) {
    const result = await cached.result
    if (credentials.get(key) === cached && cached.reading?.isCurrent()) {
      return result
    }
  }
  return undefined
}

function cachedCredential(
  principal: CredentialPrincipal,
  state: GhAuthState,
  read: () => Promise<CredentialReading>
): Promise<GitHubBrokerCredential> {
  if (state !== observedAuth) {
    return Promise.reject(new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE))
  }
  const key = credentialKey(principal)
  const now = Date.now()
  const previous = credentials.get(key)
  if (previous && previous.expires > now && (!previous.reading || previous.reading.isCurrent())) {
    return previous.result
  }
  for (const [entry, value] of credentials) {
    if (value.expires <= now || credentials.size >= CREDENTIAL_CACHE_MAX) {
      credentials.delete(entry)
    }
  }
  const invalidate = () => {
    entry.invalidated = true
    if (credentials.get(key) === entry) {
      credentials.delete(key)
    }
  }
  const isCurrent = async () => {
    await ghAuthState()
    if (!entry.reading?.isCurrent() || principal.expiresAt <= Date.now()) {
      invalidate()
    }
    return !entry.invalidated
  }
  const entry: CachedCredential = {
    expires: Math.min(principal.expiresAt, now + CREDENTIAL_CACHE_TTL_MS),
    invalidated: false,
    result: read()
      .then((reading) => {
        entry.reading = reading
        if (entry.invalidated || !reading.isCurrent() || principal.expiresAt <= Date.now()) {
          throw new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
        }
        return { value: reading.value, isCurrent, invalidate }
      })
      .catch((error: unknown) => {
        invalidate()
        throw error
      })
  }
  credentials.set(key, entry)
  return entry.result
}

async function uncachedCredential(
  read: () => Promise<CredentialReading>
): Promise<GitHubBrokerCredential> {
  const reading = await read()
  let invalidated = false
  return {
    value: reading.value,
    isCurrent: async () => {
      if (invalidated || !reading.isCurrent()) {
        return false
      }
      const current = await read().catch(() => undefined)
      return Boolean(current?.isCurrent() && reading.isCurrent() && !invalidated)
    },
    invalidate: () => {
      invalidated = true
    }
  }
}

export async function githubBrokerActiveCredential(): Promise<string> {
  return await lookupGhCredential()
}

async function lookupKeychainCredential(repository: string): Promise<string> {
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
        input: `protocol=https\nhost=github.com\npath=${repository}.git\n\n`,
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
