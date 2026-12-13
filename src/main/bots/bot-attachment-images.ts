// Shared chat-attachment admission for bots (item comments and group rooms): copies local desktop
// files into this host's attachment store, validates committed store image paths under chat limits,
// and claims referenced uploads against owning structured sessions.
import {
  botFailure,
  type BotFailure,
  type BotFailureCode
} from '../../shared/bots/bot-failure-copy'
import { lstat, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import {
  AGENT_SESSION_ATTACHMENTS_DIR_NAME,
  AGENT_SESSION_ATTACHMENT_MAX_BYTES,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES
} from '../../shared/agent-session/agent-session-attachments'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isAgentInlineImagePath } from '../../shared/native-chat/input/composer/agent-inline-image-types'
import { parseAgentSessionAttachmentStorePath } from '../native-chat/agent-session-attachments/agent-session-attachment-references'
import { isAgentSessionAttachmentExpiredError } from '../native-chat/agent-session-attachments/agent-session-attachment-claims'
import type { AgentSessionAttachmentClaimer } from '../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import type { AgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store'
import {
  admitHostFile,
  copyLocalFileIntoAttachmentStore,
  hostPathOfFileUrl,
  type HostPathAccess
} from '../native-chat/agent-session-attachments/agent-session-attachment-path-copy'

const MB = 1024 * 1024
// Any chat-attachment store path, this host's or not: with no store to read, none can be told apart.
const STORE_REFERENCE = new RegExp(
  `${AGENT_SESSION_ATTACHMENTS_DIR_NAME}[\\\\/][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`,
  'i'
)

export type BotAttachmentStore = Pick<
  AgentSessionAttachmentStore,
  'rootDir' | 'isUploadInFlight' | 'storeWith'
>

export type BotAttachmentImage = { path: string; name: string; bytes: number }

export type BotAttachmentErrorFactory = (failure: BotFailure) => Error

/** The surface's own words for count, total-size and not-an-upload refusals. */
export type BotAttachmentImageLabels = {
  tooMany: BotFailureCode
  tooLarge: BotFailureCode
  notStored: BotFailureCode
}

const MAX_MB = AGENT_SESSION_ATTACHMENT_MAX_BYTES / MB
const TOTAL_MAX_MB = AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES / MB

export function hasAttachmentStoreReference(text: string): boolean {
  return STORE_REFERENCE.test(text)
}

/** A local image (or with `anyKind`, any file) outside the store, copied in, read no further than
 *  `access` lets its namer read; for the owner, a store path as it is. */
export async function copyLocalAttachmentToStore(
  store: BotAttachmentStore,
  path: string,
  refused: BotAttachmentErrorFactory,
  anyKind = false,
  access: HostPathAccess = {}
): Promise<string> {
  const named = hostPathOfFileUrl(path)
  if (!isAbsolute(named) || (!anyKind && !isAgentInlineImagePath(named))) {
    return named
  }
  const copied = await copyLocalFileIntoAttachmentStore(store, named, {
    ...access,
    folders: 'refuse'
  })
  if (copied.status === 'attached') {
    return copied.path
  }
  throw refused(
    copied.status === 'failed' && copied.overLimit
      ? botFailure('attachmentTooLarge', { name: basename(named), maxMb: MAX_MB })
      : botFailure('attachmentUnreadable', { name: basename(named) })
  )
}

/** Refuses, before any image is copied in, a count or total over the chat limits: each outside image
 *  is copied (a repeated one too), a store image counts once as admitStoredAttachmentImages does. A
 *  file `access` keeps from its namer is refused first, so no size of it is told. */
export async function assertLocalImagesFit(
  store: BotAttachmentStore,
  paths: readonly string[],
  labels: BotAttachmentImageLabels,
  refused: BotAttachmentErrorFactory,
  access: HostPathAccess = {}
): Promise<void> {
  if (paths.length > AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT) {
    throw refused(botFailure(labels.tooMany, { max: AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT }))
  }
  const counted = new Set<string>()
  const owner = !access.readScope || access.readScope.kind === 'unrestricted'
  const sizes = await Promise.all(
    paths.map(async (path) => {
      if (!isAbsolute(path)) {
        return 0
      }
      if (owner && parseAgentSessionAttachmentStorePath(store.rootDir, path)) {
        if (counted.has(path)) {
          return 0
        }
        counted.add(path)
        return (await stat(path).catch(() => null))?.size ?? 0
      }
      const admitted = await admitHostFile(path, access)
      if (admitted.status !== 'file') {
        throw refused(botFailure('attachmentUnreadable', { name: basename(path) }))
      }
      return admitted.size
    })
  )
  const over = sizes.findIndex((size) => size > AGENT_SESSION_ATTACHMENT_MAX_BYTES)
  if (over !== -1) {
    throw refused(botFailure('attachmentTooLarge', { name: basename(paths[over]!), maxMb: MAX_MB }))
  }
  const total = sizes.reduce((sum, size) => sum + size, 0)
  if (total > AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES) {
    throw refused(
      botFailure(labels.tooLarge, { totalMb: Math.ceil(total / MB), maxMb: TOTAL_MAX_MB })
    )
  }
}

/** Validates committed store image paths under chat count, per-file, total-byte, and symlink rules. */
export async function admitStoredAttachmentImages(
  store: BotAttachmentStore,
  paths: readonly string[],
  labels: BotAttachmentImageLabels,
  refused: BotAttachmentErrorFactory
): Promise<BotAttachmentImage[]> {
  if (paths.length > AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT) {
    throw refused(botFailure(labels.tooMany, { max: AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT }))
  }
  const root = paths.length > 0 ? await realpath(store.rootDir).catch(() => null) : null
  const images: BotAttachmentImage[] = []
  let total = 0
  for (const path of paths) {
    const stored = parseAgentSessionAttachmentStorePath(store.rootDir, path)
    if (!stored || !root || !isAgentInlineImagePath(stored.name)) {
      throw refused(botFailure(labels.notStored))
    }
    if (store.isUploadInFlight(stored.uploadId)) {
      throw refused(botFailure('attachmentUploading', { name: stored.name }))
    }
    const info = await lstat(path).catch(() => null)
    // A symlink, folder or swapped path is refused like a missing one: only the committed file.
    const real = info?.isFile() ? await realpath(path).catch(() => null) : null
    if (!info?.isFile() || real !== join(root, stored.uploadId, stored.name)) {
      throw refused(botFailure('attachmentExpired', { names: stored.name }))
    }
    if (info.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
      throw refused(botFailure('attachmentTooLarge', { name: stored.name, maxMb: MAX_MB }))
    }
    total += info.size
    images.push({ path, name: stored.name, bytes: info.size })
  }
  if (total > AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES) {
    throw refused(
      botFailure(labels.tooLarge, { totalMb: Math.ceil(total / MB), maxMb: TOTAL_MAX_MB })
    )
  }
  return images
}

/** Claims every store upload referenced by `body` for each owning session; throws via `refused`. */
export async function claimAttachmentBody(
  claim: AgentSessionAttachmentClaimer,
  sessionIds: readonly string[],
  body: AgentJournalMessageItem,
  options: {
    logPrefix: string
    retry: BotFailure
    refused: BotAttachmentErrorFactory
  }
): Promise<void> {
  try {
    for (const sessionId of new Set(sessionIds)) {
      await claim(sessionId, body)
    }
  } catch (error) {
    if (isAgentSessionAttachmentExpiredError(error)) {
      const names = error.expired.map(({ name }) => name).join(', ')
      throw options.refused(botFailure('attachmentExpired', { names }))
    }
    console.warn(options.logPrefix, error)
    throw options.refused(options.retry)
  }
}
