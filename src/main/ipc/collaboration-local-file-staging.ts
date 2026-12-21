import { createHash, randomUUID } from 'node:crypto'
import { open, realpath } from 'node:fs/promises'
import { basename } from 'node:path'
import type { WebContents } from 'electron'
import { collaborationFailure } from '../people/collaboration-cloud-client'
import { collaborationMediaType } from '../people/collaboration-file-media'

export const MAX_COLLABORATION_LOCAL_FILE_BYTES = 25 * 1024 * 1024
export const SELECTION_TTL_MS = 10 * 60_000
export const MAX_SELECTIONS = 32

export type SelectionBase = {
  selectionHandle: string
  name: string
  sizeBytes: number
  sha256: string
  mediaType: string
  renderer: number
  accountId: string
  expires: number
}

export type LocalFileSelection =
  | (SelectionBase & {
      kind: 'path'
      path: string
      device: number
      inode: number
      modified: number
    })
  | (SelectionBase & {
      kind: 'bytes'
      bytes: Uint8Array<ArrayBuffer>
    })

export type PublicSelection = {
  selectionHandle: string
  name: string
  sizeBytes: number
  sha256: string
  mediaType: string
}

export function pruneLocalFileSelections(selected: Map<string, LocalFileSelection>): void {
  const now = Date.now()
  for (const [id, selection] of selected) {
    if (selection.expires <= now || selected.size >= MAX_SELECTIONS) {
      selected.delete(id)
    }
  }
}

export async function stageLocalFilePath(
  selected: Map<string, LocalFileSelection>,
  filePath: string,
  sender: WebContents,
  accountId: string,
  isCurrent: () => boolean
) {
  if (sender.isDestroyed() || !isCurrent()) {
    return collaborationFailure('ACCOUNT_CHANGED', 409)
  }
  let selectedPath: string
  try {
    selectedPath = await realpath(filePath)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code
    return code === 'ENOENT'
      ? collaborationFailure('NOT_FOUND', 404)
      : collaborationFailure('FILE_UNREADABLE', 403)
  }
  let file
  try {
    file = await open(selectedPath, 'r')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code
    if (code === 'EISDIR') {
      return collaborationFailure('IS_DIRECTORY', 400)
    }
    return code === 'ENOENT'
      ? collaborationFailure('NOT_FOUND', 404)
      : collaborationFailure('FILE_UNREADABLE', 403)
  }
  try {
    const stats = await file.stat()
    if (stats.isDirectory()) {
      return collaborationFailure('IS_DIRECTORY', 400)
    }
    if (!stats.isFile()) {
      return collaborationFailure('UNSUPPORTED_FILE', 400)
    }
    if (stats.size > MAX_COLLABORATION_LOCAL_FILE_BYTES) {
      return collaborationFailure('TOO_LARGE', 413)
    }
    const digest = createHash('sha256')
    let bytes = 0
    for await (const chunk of file.createReadStream({ autoClose: false })) {
      bytes += chunk.length
      if (bytes > stats.size || !isCurrent()) {
        return collaborationFailure('FILE_SELECTION_CHANGED', 409)
      }
      digest.update(chunk)
    }
    const current = await file.stat()
    if (
      bytes !== stats.size ||
      current.mtimeMs !== stats.mtimeMs ||
      !isCurrent() ||
      sender.isDestroyed()
    ) {
      return collaborationFailure('FILE_SELECTION_CHANGED', 409)
    }
    pruneLocalFileSelections(selected)
    const name = basename(filePath)
    const value: PublicSelection = {
      selectionHandle: randomUUID(),
      name,
      sizeBytes: bytes,
      sha256: digest.digest('hex'),
      mediaType: await collaborationMediaType(name)
    }
    selected.set(value.selectionHandle, {
      ...value,
      kind: 'path',
      path: selectedPath,
      device: stats.dev,
      inode: stats.ino,
      modified: stats.mtimeMs,
      renderer: sender.id,
      accountId,
      expires: Date.now() + SELECTION_TTL_MS
    })
    return { ok: true as const, value }
  } finally {
    await file.close()
  }
}

export async function stageLocalFileBytes(
  selected: Map<string, LocalFileSelection>,
  rawName: string,
  dataBase64: string,
  sender: WebContents,
  accountId: string,
  isCurrent: () => boolean
) {
  if (sender.isDestroyed() || !isCurrent()) {
    return collaborationFailure('ACCOUNT_CHANGED', 409)
  }
  const name = basename(rawName.trim())
  if (!name || name === '.' || name === '..') {
    return collaborationFailure('INVALID_REQUEST', 400)
  }
  const buffer = Buffer.from(dataBase64, 'base64')
  if (buffer.byteLength > MAX_COLLABORATION_LOCAL_FILE_BYTES) {
    return collaborationFailure('TOO_LARGE', 413)
  }
  const bytes = new Uint8Array(new ArrayBuffer(buffer.byteLength))
  bytes.set(buffer)
  pruneLocalFileSelections(selected)
  const value: PublicSelection = {
    selectionHandle: randomUUID(),
    name,
    sizeBytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    mediaType: await collaborationMediaType(name)
  }
  selected.set(value.selectionHandle, {
    ...value,
    kind: 'bytes',
    bytes,
    renderer: sender.id,
    accountId,
    expires: Date.now() + SELECTION_TTL_MS
  })
  return { ok: true as const, value }
}
