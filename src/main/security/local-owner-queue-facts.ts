import { createHash } from 'node:crypto'
import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync
} from 'node:fs'
import { join } from 'node:path'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import { readExistingActiveKnotportProfile } from '../knotport-profiles/profile-index-store'
import { writeFileAtomicallyIfUnchanged } from '../filesystem/atomic-file-publication'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { GitHubBrokerRepositoryScope } from './github-broker-scope'
import { localOwnerQueueKey, type LocalOwnerQueueKey } from './local-owner-queue-key'
import type { PairedOwnerExecutionProof } from './paired-owner-execution'

export type LocalOwnerQueueFact = {
  sessionId: string
  messageId: string
  epoch: string
  fingerprint: string
  workspaceId: string
  provider: string
  expiresAt: number
  ceiling: AgentJournalMessageItem['queuedPermissionCeiling'] | null
  githubBinding?: string
  pairedOwner?: PairedOwnerExecutionProof
  sourceAccount: { account: string; providerSwitchFence: number | null }
  pick?: {
    target: string
    destination?: { submissionId: string; account: string; switchFence: number }
  }
}

type SignedFact = { fact: string; signature: string }
type Shelf = Record<string, SignedFact>
const sizeLimit = 512 * 1024
const maxFacts = 1_024
export const LOCAL_OWNER_QUEUE_TTL_MS = 15 * 60_000

export function localOwnerQueuePrivateDirectory(): string {
  return join(getProfileUserDataPath(), 'owner-queue-private')
}

export function localOwnerQueueDeniedPath(): string | undefined {
  try {
    return hasAppEnvironment() ? localOwnerQueuePrivateDirectory() : undefined
  } catch {
    return undefined
  }
}

function shelfPath(): string {
  return join(localOwnerQueuePrivateDirectory(), 'facts.json')
}

function keyOf(sessionId: string, messageId: string): string {
  return JSON.stringify([sessionId, messageId])
}

function privateDirectory(create: boolean): string {
  const path = localOwnerQueuePrivateDirectory()
  if (create) {
    try {
      mkdirSync(path, { mode: 0o700 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error
      }
    }
  }
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) {
    throw new Error('The local owner queue directory is not private')
  }
  return path
}

function readShelf(path: string): { content: string | null; shelf: Shelf } {
  let descriptor: number | undefined
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = fstatSync(descriptor)
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid?.() ||
      stat.nlink !== 1 ||
      (stat.mode & 0o077) !== 0 ||
      stat.size > sizeLimit
    ) {
      throw new Error('The local owner queue shelf is not private')
    }
    const content = readFileSync(descriptor, 'utf8')
    const shelf: unknown = JSON.parse(content)
    if (!shelf || typeof shelf !== 'object' || Array.isArray(shelf)) {
      throw new Error('Invalid local owner queue shelf')
    }
    return { content, shelf: shelf as Shelf }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
    return { content: null, shelf: {} }
  } finally {
    if (descriptor !== undefined) {
      closeSync(descriptor)
    }
  }
}

async function activeProfileId(): Promise<string | undefined> {
  return (await readExistingActiveKnotportProfile(getProfileUserDataPath()))?.profile.id
}

export function queueGithubScopeBinding(botId: string, scope: GitHubBrokerRepositoryScope): string {
  return createHash('sha256')
    .update(
      JSON.stringify([botId, scope.repository, scope.account, scope.botProjectId, scope.botGrantId])
    )
    .digest('hex')
}

export async function persistLocalOwnerQueueFact(
  info: LocalOwnerQueueFact,
  current: () => boolean,
  allowCreate: boolean
): Promise<boolean> {
  try {
    const profileId = await activeProfileId()
    if (!profileId || !current()) {
      return false
    }
    const signer = await localOwnerQueueKey(privateDirectory(allowCreate), allowCreate)
    if (
      (await activeProfileId()) !== profileId ||
      !signer?.current() ||
      !current() ||
      info.expiresAt <= Date.now()
    ) {
      return false
    }
    const fact = JSON.stringify({ ...info, profileId })
    const path = shelfPath()
    const { content, shelf } = readShelf(path)
    const key = keyOf(info.sessionId, info.messageId)
    delete shelf[key]
    shelf[key] = { fact, signature: signer.sign(fact) }
    const next = JSON.stringify(Object.fromEntries(Object.entries(shelf).slice(-maxFacts)))
    return (
      Buffer.byteLength(next) <= sizeLimit &&
      writeFileAtomicallyIfUnchanged(path, content, next, { mode: 0o600, credential: true })
    )
  } catch {
    // An unavailable key or shelf leaves the card runnable on the protected route.
    return false
  }
}

function verifyFact(
  signer: LocalOwnerQueueKey,
  signed: SignedFact,
  sessionId: string,
  messageId: string,
  profileId: string
): LocalOwnerQueueFact | undefined {
  if (
    typeof signed.fact !== 'string' ||
    typeof signed.signature !== 'string' ||
    !signer.verify(signed.fact, signed.signature)
  ) {
    return undefined
  }
  const fact: LocalOwnerQueueFact & { profileId: string } = JSON.parse(signed.fact)
  return fact.sessionId === sessionId &&
    fact.messageId === messageId &&
    fact.profileId === profileId &&
    Number.isSafeInteger(fact.expiresAt) &&
    fact.expiresAt > Date.now() &&
    fact.expiresAt <= Date.now() + LOCAL_OWNER_QUEUE_TTL_MS
    ? fact
    : undefined
}

type VerifiedQueueFact = LocalOwnerQueueFact & { signingKeyCurrent: () => boolean }

async function openFact(
  sessionId: string,
  messageId: string,
  consume: boolean
): Promise<VerifiedQueueFact | undefined> {
  try {
    const directory = privateDirectory(false)
    const path = shelfPath()
    const key = keyOf(sessionId, messageId)
    // The common delivery path need not unseal a key for cards without a signed fact.
    if (!Object.hasOwn(readShelf(path).shelf, key)) {
      return undefined
    }
    const profileId = await activeProfileId()
    const signer = profileId ? await localOwnerQueueKey(directory, false) : undefined
    if (!profileId || (await activeProfileId()) !== profileId || !signer?.current()) {
      return undefined
    }
    const { content, shelf } = readShelf(path)
    const signed = shelf[key]
    const fact = signed ? verifyFact(signer, signed, sessionId, messageId, profileId) : undefined
    if (!fact) {
      return undefined
    }
    if (consume) {
      delete shelf[key]
      if (
        !writeFileAtomicallyIfUnchanged(path, content, JSON.stringify(shelf), {
          mode: 0o600,
          credential: true
        })
      ) {
        return undefined
      }
    }
    return { ...fact, signingKeyCurrent: signer.current }
  } catch {
    return undefined
  }
}

export function readLocalOwnerQueueFact(sessionId: string, messageId: string) {
  return openFact(sessionId, messageId, false)
}

export function takeLocalOwnerQueueFact(sessionId: string, messageId: string) {
  return openFact(sessionId, messageId, true)
}

export function forgetLocalOwnerQueueFact(sessionId: string, messageId: string): void {
  try {
    privateDirectory(false)
    const path = shelfPath()
    const { content, shelf } = readShelf(path)
    const key = keyOf(sessionId, messageId)
    if (Object.hasOwn(shelf, key)) {
      delete shelf[key]
      writeFileAtomicallyIfUnchanged(path, content, JSON.stringify(shelf), {
        mode: 0o600,
        credential: true
      })
    }
  } catch {
    // A missing shelf has no fact to invalidate.
  }
}
