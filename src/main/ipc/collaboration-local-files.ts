import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { basename } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { BrowserWindow, dialog, type WebContents } from 'electron'
import {
  COLLABORATION_TRANSFER_PROGRESS_CHANNEL,
  type CollaborationInput,
  type CollaborationTransferProgress
} from '../../shared/conversations/collaboration-wire'
import { mainSessionFetch } from '../network/main-session-fetch'
import { KnotportCloudRequestError } from '../knotport-profiles/cloud-auth/profile-cloud-request-error'
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import { collaborationFailure } from '../people/collaboration-cloud-client'
import type { SyncAuth } from '../people/people-sync-client'
import { stageLocalDownload } from './filesystem/downloads/save-local-download'
import { collaborationMediaType } from '../people/collaboration-file-media'

const MAX_FILE_BYTES = 25 * 1024 * 1024
const SELECTION_TTL_MS = 10 * 60_000
const MAX_SELECTIONS = 32

type Selection = {
  selectionHandle: string
  name: string
  sizeBytes: number
  sha256: string
  mediaType: string
  path: string
  device: number
  inode: number
  modified: number
  renderer: number
  accountId: string
  expires: number
}

function contentDispositionName(response: Response): string {
  const header = response.headers.get('content-disposition')
  const encoded = header?.match(/(?:^|;)\s*filename\*=UTF-8''([^;]+)/i)?.[1]
  if (encoded) {
    try {
      return decodeURIComponent(encoded)
    } catch {
      // Use the ASCII name when the extended filename is invalid.
    }
  }
  return header?.match(/(?:^|;)\s*filename="([^"]+)"/i)?.[1] ?? 'download'
}

function reportProgress(
  sender: WebContents,
  transferId: string,
  direction: CollaborationTransferProgress['direction'],
  totalBytes: number | null
) {
  let lastReport = 0
  return (transferredBytes: number): void => {
    if (transferredBytes !== totalBytes && Date.now() - lastReport < 100) {
      return
    }
    lastReport = Date.now()
    const event: CollaborationTransferProgress = {
      transferId,
      direction,
      totalBytes,
      transferredBytes
    }
    sender.send(COLLABORATION_TRANSFER_PROGRESS_CHANNEL, event)
  }
}

export class CollaborationLocalFiles {
  private readonly selected = new Map<string, Selection>()

  clear(): void {
    this.selected.clear()
  }

  async select(sender: WebContents, accountId: string, isCurrent: () => boolean) {
    const options = { properties: ['openFile' as const] }
    const parent = BrowserWindow.fromWebContents(sender)
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    const path = result.filePaths[0]
    if (result.canceled || !path || sender.isDestroyed() || !isCurrent()) {
      return { ok: true as const, value: null }
    }
    const selectedPath = await realpath(path)
    const file = await open(selectedPath, 'r')
    try {
      const stats = await file.stat()
      if (!stats.isFile() || stats.size > MAX_FILE_BYTES) {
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
      for (const [id, selection] of this.selected) {
        if (selection.expires <= Date.now() || this.selected.size >= MAX_SELECTIONS) {
          this.selected.delete(id)
        }
      }
      const value = {
        selectionHandle: randomUUID(),
        name: basename(path),
        sizeBytes: bytes,
        sha256: digest.digest('hex'),
        mediaType: await collaborationMediaType(basename(path))
      }
      this.selected.set(value.selectionHandle, {
        ...value,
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

  async upload(
    input: CollaborationInput<'files.upload'>,
    auth: SyncAuth,
    sender: WebContents,
    accountId: string,
    isCurrent: () => boolean
  ) {
    const selection = this.selected.get(input.selectionHandle)
    if (
      !selection ||
      selection.accountId !== accountId ||
      selection.renderer !== sender.id ||
      selection.expires <= Date.now() ||
      !isCurrent()
    ) {
      return collaborationFailure('FILE_SELECTION_EXPIRED', 410)
    }
    const file = await open(selection.path, 'r')
    try {
      const stat = await file.stat()
      if (
        !stat.isFile() ||
        stat.size !== selection.sizeBytes ||
        stat.dev !== selection.device ||
        stat.ino !== selection.inode ||
        stat.mtimeMs !== selection.modified
      ) {
        return collaborationFailure('FILE_SELECTION_CHANGED', 409)
      }
      const progress = reportProgress(sender, input.uploadId, 'upload', stat.size)
      progress(0)
      // Chromium's fetch refuses a Content-Length header, and the server refuses a chunked body:
      // send the bounded file as bytes so the length comes from the body itself.
      const bytes = new Uint8Array(stat.size)
      const { bytesRead } = await file.read(bytes, 0, stat.size, 0)
      if (
        bytesRead !== stat.size ||
        createHash('sha256').update(bytes).digest('hex') !== selection.sha256 ||
        !isCurrent() ||
        sender.isDestroyed()
      ) {
        return collaborationFailure('FILE_SELECTION_CHANGED', 409)
      }
      const response = await this.request(
        auth,
        `/spaces/${input.spaceId}/files/uploads/${input.uploadId}`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: bytes
        }
      )
      progress(stat.size)
      await cancelUnreadResponseBody(response)
      return response.ok
        ? { ok: true as const, value: { uploaded: true } }
        : collaborationFailure('FILE_UPLOAD_FAILED', response.status)
    } finally {
      await file.close()
    }
  }

  async download(
    path: string,
    transferId: string,
    name: string | undefined,
    auth: SyncAuth,
    sender: WebContents,
    isCurrent: () => boolean
  ) {
    if (name === undefined) {
      const metadata = await this.request(auth, path, { method: 'HEAD' })
      if (!metadata.ok) {
        await cancelUnreadResponseBody(metadata)
        return collaborationFailure('FILE_DOWNLOAD_FAILED', metadata.status)
      }
      name = contentDispositionName(metadata)
    }
    let errorStatus = 0
    const result = await stageLocalDownload(
      sender,
      name,
      async (target) => {
        if (!isCurrent()) {
          return false
        }
        const response = await this.request(auth, path)
        if (!response.ok || !response.body) {
          errorStatus = response.status
          await cancelUnreadResponseBody(response)
          return false
        }
        const size = Number.parseInt(response.headers.get('content-length') ?? '', 10)
        const progress = reportProgress(
          sender,
          transferId,
          'download',
          Number.isFinite(size) ? size : null
        )
        async function* bounded(body: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
          const reader = body.getReader()
          try {
            let bytes = 0
            for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
              bytes += chunk.value.length
              if (bytes > MAX_FILE_BYTES || !isCurrent() || sender.isDestroyed()) {
                throw new Error('The file download is no longer available')
              }
              progress(bytes)
              yield chunk.value
            }
          } finally {
            await reader.cancel().catch(() => {})
            reader.releaseLock()
          }
        }
        await pipeline(
          Readable.from(bounded(response.body)),
          createWriteStream(target, { flags: 'wx', mode: 0o600 })
        )
        return isCurrent()
      },
      isCurrent
    )
    return errorStatus
      ? collaborationFailure('FILE_DOWNLOAD_FAILED', errorStatus)
      : { ok: true as const, value: { saved: !result.canceled } }
  }

  private async request(
    auth: SyncAuth,
    path: string,
    init?: RequestInit & { duplex?: 'half' }
  ): Promise<Response> {
    const headers = new Headers(init?.headers)
    headers.set('authorization', `Bearer ${auth.accessToken}`)
    const response = await mainSessionFetch(`${auth.baseUrl}/v1/cloud/collaboration${path}`, {
      ...init,
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(120_000)
    })
    if (response.status === 401) {
      await cancelUnreadResponseBody(response)
      throw new KnotportCloudRequestError(401)
    }
    return response
  }
}
