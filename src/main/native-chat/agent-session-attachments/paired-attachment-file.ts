import { createHash } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { lstat, open, readdir, realpath, type FileHandle } from 'node:fs/promises'
import { basename, dirname, extname, join, normalize } from 'node:path'
import { clampUtf8TextPrefix } from '../../../shared/text/utf8-byte-limits'
import {
  isSafeSessionScopeId,
  SESSION_ATTACHMENTS_SCOPE_DIR_NAME
} from '../../security/session-attachment-scope'
import { parseAgentSessionAttachmentStorePath } from './agent-session-attachment-references'
import type { MobileAttachment } from '../../../shared/rpc-contract/bot-attachment-download'

const MAX_BYTES = 64 * 1024 * 1024
const CHUNK_BYTES = 192 * 1024
const NO_FOLLOW = constants.O_NOFOLLOW

export class PairedAttachmentError extends Error {
  constructor(
    readonly code:
      | 'forbidden'
      | 'unauthorized'
      | 'revoked'
      | 'not_found'
      | 'too_large'
      | 'invalid_argument'
  ) {
    super(
      {
        forbidden: 'This connection cannot download bot attachments.',
        unauthorized: 'A paired owner device is required.',
        revoked: 'This device no longer has access.',
        not_found: 'This attachment is unavailable.',
        too_large: 'This attachment exceeds the 64 MiB download limit.',
        invalid_argument: 'The attachment offset is outside the file.'
      }[code]
    )
  }
}

export type PairedAttachmentRecord = readonly [
  kind: 'item' | 'chat',
  parentId: string,
  eventId: string
]

/** Identifies the bytes. Dispatching a message links its files into the session's scope, which
 *  changes only `ctimeNs` and `nlink`, so neither may reach an ID a phone already holds. */
function contentVersion(stats: BigIntStats): string {
  return [stats.dev, stats.ino, stats.size, stats.mtimeNs].join(':')
}

/** Any change to the inode, including its links, between the checks around a read. */
function inodeVersion(stats: BigIntStats): string {
  return [contentVersion(stats), stats.ctimeNs, stats.nlink].join(':')
}

/** Whether every link besides the upload itself is one `materializeSessionScopedAttachmentPath`
 *  makes. Each must be reached without symlinks, or one link could be counted twice and hide
 *  another outside the scope directory. */
async function hasOnlySessionScopeLinks(
  canonicalRoot: string,
  upload: { uploadId: string; name: string },
  stats: BigIntStats
): Promise<boolean> {
  let unaccounted = stats.nlink - 1n
  if (unaccounted === 0n) {
    return true
  }
  const scopeRoot = join(dirname(canonicalRoot), SESSION_ATTACHMENTS_SCOPE_DIR_NAME)
  for (const sessionId of await readdir(scopeRoot)) {
    if (!isSafeSessionScopeId(sessionId)) {
      continue
    }
    const path = join(scopeRoot, sessionId, upload.uploadId, upload.name)
    const linked = await lstat(path, { bigint: true }).catch(() => null)
    if (
      linked?.isFile() &&
      linked.dev === stats.dev &&
      linked.ino === stats.ino &&
      (await realpath(path)) === path
    ) {
      unaccounted -= 1n
      if (unaccounted === 0n) {
        return true
      }
    }
  }
  return false
}

function attachmentKey(record: PairedAttachmentRecord, uploadId: string): string {
  return createHash('sha256')
    .update(JSON.stringify([...record, uploadId]))
    .digest('hex')
}

function attachmentId(key: string, stats: BigIntStats): string {
  // The store persists an immutable upload UUID in each admitted path. Bind its public ID to this
  // record and file version so an old ID cannot continue reading after the bytes are replaced.
  return `${key}.${createHash('sha256').update(contentVersion(stats)).digest('hex')}`
}

const ATTACHMENT_EXTENSIONS = new Set([
  '.pdf',
  '.zip',
  '.md',
  '.markdown',
  '.html',
  '.htm',
  '.csv',
  '.txt',
  '.json',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.heic'
])

function safeName(name: string, uploadId: string): string {
  const clean = name
    .normalize('NFC')
    .replace(/[\p{C}/\\:]/gu, '_')
    .trim()
    .replace(/^\.+|[. ]+$/g, '')
  const ext = extname(clean)
  const suffix = ATTACHMENT_EXTENSIONS.has(ext.toLowerCase()) ? ext : '.bin'
  const stem = clampUtf8TextPrefix(basename(clean, ext), 240 - suffix.length)
  return (stem || uploadId) + suffix
}

/** Resolve only a recorded, committed file. The canonical path must be the literal upload entry.
 *  Keep the descriptor open between identity verification and the positional read. */
async function openPairedFile(root: string, path: string) {
  const parsed = parseAgentSessionAttachmentStorePath(root, path)
  if (!parsed || path !== normalize(path) || /[\\\p{C}]/u.test(parsed.name) || !NO_FOLLOW) {
    throw new PairedAttachmentError('not_found')
  }
  let handle: FileHandle | undefined
  try {
    if (!(await lstat(root)).isDirectory()) {
      throw new PairedAttachmentError('not_found')
    }
    const canonicalRoot = await realpath(root)
    const entry = join(canonicalRoot, parsed.uploadId, parsed.name)
    const before = await lstat(entry, { bigint: true })
    if (
      !before.isFile() ||
      (await realpath(entry)) !== entry ||
      !(await hasOnlySessionScopeLinks(canonicalRoot, parsed, before))
    ) {
      throw new PairedAttachmentError('not_found')
    }
    handle = await open(entry, constants.O_RDONLY | NO_FOLLOW | constants.O_NONBLOCK)
    const stats = await handle.stat({ bigint: true })
    if (
      !stats.isFile() ||
      inodeVersion(stats) !== inodeVersion(before) ||
      (await realpath(root)) !== canonicalRoot ||
      (await realpath(entry)) !== entry
    ) {
      throw new PairedAttachmentError('not_found')
    }
    return { handle, stats, parsed, entry }
  } catch {
    await handle?.close().catch(() => undefined)
    throw new PairedAttachmentError('not_found')
  }
}

export async function projectPairedAttachments(
  root: string,
  record: PairedAttachmentRecord,
  paths: readonly string[]
): Promise<MobileAttachment[]> {
  const attachments: MobileAttachment[] = []
  for (const path of new Set(paths)) {
    try {
      const { handle, stats, parsed } = await openPairedFile(root, path)
      try {
        attachments.push({
          id: attachmentId(attachmentKey(record, parsed.uploadId), stats),
          name: safeName(parsed.name, parsed.uploadId),
          bytes: Number(stats.size)
        })
      } finally {
        await handle.close()
      }
    } catch (error) {
      if (!(error instanceof PairedAttachmentError)) {
        throw error
      }
    }
  }
  return attachments
}

// JSON/base64 carries no browser content type or disposition. The mobile client saves using the
// sanitized display name, which keeps only allowlisted extensions and otherwise uses .bin.
export async function readPairedAttachmentChunk(
  root: string,
  record: PairedAttachmentRecord,
  paths: readonly string[],
  id: string,
  offset: number
): Promise<{ offset: number; bytes: number; data: string }> {
  for (const path of new Set(paths)) {
    const upload = parseAgentSessionAttachmentStorePath(root, path)
    if (!upload) {
      continue
    }
    const key = attachmentKey(record, upload.uploadId)
    if (!id.startsWith(`${key}.`)) {
      continue
    }
    let file: Awaited<ReturnType<typeof openPairedFile>>
    try {
      file = await openPairedFile(root, path)
    } catch (error) {
      if (!(error instanceof PairedAttachmentError)) {
        throw error
      }
      continue
    }
    const { handle, stats, entry } = file
    try {
      if (attachmentId(key, stats) !== id) {
        continue
      }
      if (stats.size > BigInt(MAX_BYTES)) {
        throw new PairedAttachmentError('too_large')
      }
      const bytes = Number(stats.size)
      if (offset > bytes) {
        throw new PairedAttachmentError('invalid_argument')
      }
      const data = Buffer.alloc(Math.min(CHUNK_BYTES, bytes - offset))
      if (
        data.length > 0 &&
        (await handle.read(data, 0, data.length, offset)).bytesRead !== data.length
      ) {
        throw new PairedAttachmentError('not_found')
      }
      const after = await handle.stat({ bigint: true })
      if (
        inodeVersion(after) !== inodeVersion(stats) ||
        (await realpath(entry)) !== entry ||
        inodeVersion(await lstat(entry, { bigint: true })) !== inodeVersion(after)
      ) {
        throw new PairedAttachmentError('not_found')
      }
      return { offset, bytes, data: data.toString('base64') }
    } catch (error) {
      if (error instanceof PairedAttachmentError) {
        throw error
      }
      throw new PairedAttachmentError('not_found')
    } finally {
      await handle.close()
    }
  }
  throw new PairedAttachmentError('not_found')
}
