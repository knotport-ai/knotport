// Byte transfers for shared space files: streams a picked file to an upload and fetches a revision
// into a private per-account cache, opening only safe types and offering Save as for the rest.
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import type { CollaborationResult } from '../../shared/conversations/collaboration-wire'
import { parseChatServiceError } from '../../shared/conversations/chat-error-wire'
import { KnotportCloudRequestError } from '../knotport-profiles/cloud-auth/profile-cloud-request-error'
import { sanitizeLocalDownloadFilename } from '../ipc/filesystem/downloads/local-download-filename'
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import { collaborationFailure } from './collaboration-cloud-client'
import { MAX_COLLABORATION_REVISION_BYTES } from './collaboration-file-media'
import type { WithSyncAuth } from './people-account-ops'
import type { SyncAuth } from './people-sync-client'

const PREFIX = '/v1/cloud/collaboration'
const TRANSFER_TIMEOUT_MS = 5 * 60 * 1000
const enc = encodeURIComponent

/** Types a default app shows without running code; anything else goes through Save as. */
const SAFE_OPEN_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.heic',
  '.avif',
  '.bmp',
  '.tif',
  '.tiff',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.log',
  '.rtf',
  '.docx',
  '.xlsx',
  '.pptx',
  '.odt',
  '.ods',
  '.odp',
  '.pages',
  '.numbers',
  '.key',
  '.mp3',
  '.m4a',
  '.wav',
  '.mp4',
  '.m4v',
  '.mov'
])

export function isSafeToOpen(name: string): boolean {
  const dot = name.lastIndexOf('.')
  return dot > 0 && SAFE_OPEN_EXTENSIONS.has(name.slice(dot).toLowerCase())
}

/** The display name from Content-Disposition, reduced to one safe path segment. */
export function contentDispositionName(header: string | null, fallback: string): string {
  const star = header?.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/)
  const plain = header?.match(/filename\s*=\s*"?([^";]+)"?/)
  let raw = fallback
  try {
    raw = star ? decodeURIComponent(star[1].trim()) : (plain?.[1].trim() ?? fallback)
  } catch {
    raw = plain?.[1].trim() ?? fallback
  }
  const segment = raw.split(/[\\/]/).pop() ?? ''
  const safe = sanitizeLocalDownloadFilename(segment === '.' || segment === '..' ? '' : segment)
  return safe || fallback
}

function accountCacheRoot(root: string, accountId: string): string {
  return path.join(root, createHash('sha256').update(accountId).digest('hex').slice(0, 24))
}

/** `<root>/<account digest>/<revision>/<name>`, refusing anything that would leave the root. */
export function cachedRevisionPath(
  root: string,
  accountId: string,
  revisionKey: string,
  name: string
): string | null {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(revisionKey)) {
    return null
  }
  const account = accountCacheRoot(root, accountId)
  const target = path.resolve(account, revisionKey, name)
  const base = path.resolve(account, revisionKey) + path.sep
  return target.startsWith(base) && path.basename(target) === name ? target : null
}

export type CollaborationTransferDeps = {
  fetch: typeof globalThis.fetch
  cacheRoot: () => string
  chooseSavePath: (senderId: number, name: string) => Promise<string | null>
  openPath: (filePath: string) => Promise<string>
}

type Ctx = { accountId: string; senderId: number; withAuth: WithSyncAuth }

async function failureFrom(response: Response): Promise<CollaborationResult<never>> {
  let payload: unknown = null
  if (response.headers.get('content-type')?.includes('application/json')) {
    payload = await response.json().catch(() => null)
  } else {
    await cancelUnreadResponseBody(response)
  }
  const { code } = parseChatServiceError(payload)
  if (response.status === 401 || code === 'account_deleted') {
    throw new KnotportCloudRequestError(response.status, code ?? undefined)
  }
  return collaborationFailure(code ?? 'COLLABORATION_REQUEST_FAILED', response.status)
}

async function authed<T>(
  ctx: Ctx,
  call: (auth: SyncAuth) => Promise<CollaborationResult<T>>
): Promise<CollaborationResult<T>> {
  const result = await ctx.withAuth(call)
  return result.status === 'ok'
    ? result.value
    : collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
}

export function createCollaborationTransfers(deps: CollaborationTransferDeps) {
  // Bumped whenever cached copies are cleared, so a fetch already in flight cannot put one back.
  let cacheGeneration = 0
  async function fetchToCache(
    ctx: Ctx,
    contentPath: string,
    revisionKey: string
  ): Promise<CollaborationResult<{ filePath: string; name: string }>> {
    return authed(ctx, async (auth) => {
      const generation = cacheGeneration
      const response = await deps.fetch(`${auth.baseUrl}${PREFIX}${contentPath}`, {
        headers: { authorization: `Bearer ${auth.accessToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS)
      })
      if (!response.ok || !response.body) {
        return failureFrom(response)
      }
      if (generation !== cacheGeneration) {
        await cancelUnreadResponseBody(response)
        return collaborationFailure('ACCESS_CHANGED', 403)
      }
      const name = contentDispositionName(response.headers.get('content-disposition'), 'download')
      const target = cachedRevisionPath(deps.cacheRoot(), ctx.accountId, revisionKey, name)
      if (!target) {
        await cancelUnreadResponseBody(response)
        return collaborationFailure('INVALID_RESPONSE', 502)
      }
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
      const partial = `${target}.${randomUUID()}.partial`
      const handle = await open(partial, 'w', 0o600)
      let written = 0
      try {
        const reader = response.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) {
            break
          }
          written += value.byteLength
          if (written > MAX_COLLABORATION_REVISION_BYTES) {
            await reader.cancel()
            throw new Error('TOO_LARGE')
          }
          await handle.write(value)
        }
      } catch (error) {
        await handle.close()
        await rm(partial, { force: true })
        return error instanceof Error && error.message === 'TOO_LARGE'
          ? collaborationFailure('TOO_LARGE', 413)
          : collaborationFailure('COLLABORATION_REQUEST_FAILED', 503)
      }
      await handle.close()
      try {
        await rename(partial, target)
      } finally {
        await rm(partial, { force: true })
      }
      if (generation !== cacheGeneration) {
        await rm(target, { force: true })
        return collaborationFailure('ACCESS_CHANGED', 403)
      }
      return { ok: true, value: { filePath: target, name } }
    })
  }

  async function saveCopy(ctx: Ctx, source: { filePath: string; name: string }): Promise<boolean> {
    const destination = await deps.chooseSavePath(ctx.senderId, source.name)
    if (!destination) {
      return false
    }
    await copyFile(source.filePath, destination)
    return true
  }

  const revisionPath = (v: { spaceId: string; fileId: string; revisionId: string }): string =>
    `/spaces/${enc(v.spaceId)}/files/${enc(v.fileId)}/revisions/${enc(v.revisionId)}/content`

  async function uploadPath(
    ctx: Ctx,
    v: { spaceId: string; uploadId: string; filePath: string; sha256: string }
  ): Promise<CollaborationResult<{ uploaded: boolean }>> {
    const bytes = await readFile(v.filePath)
    if (bytes.byteLength > MAX_COLLABORATION_REVISION_BYTES) {
      return collaborationFailure('TOO_LARGE', 413)
    }
    if (createHash('sha256').update(bytes).digest('hex') !== v.sha256) {
      return collaborationFailure('SELECTION_CHANGED', 409)
    }
    return authed(ctx, async (auth) => {
      const response = await deps.fetch(
        `${auth.baseUrl}${PREFIX}/spaces/${enc(v.spaceId)}/files/uploads/${enc(v.uploadId)}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${auth.accessToken}`,
            'content-type': 'application/octet-stream'
          },
          body: bytes,
          redirect: 'error',
          signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS)
        }
      )
      if (!response.ok) {
        return failureFrom(response)
      }
      await cancelUnreadResponseBody(response)
      return { ok: true, value: { uploaded: true } }
    })
  }

  return {
    uploadPath,

    async preview(
      ctx: Ctx,
      v: { spaceId: string; fileId: string; revisionId: string }
    ): Promise<CollaborationResult<{ filePath: string }>> {
      const cached = await fetchToCache(ctx, revisionPath(v), v.revisionId)
      return cached.ok ? { ok: true, value: { filePath: cached.value.filePath } } : cached
    },

    async open(
      ctx: Ctx,
      v: { spaceId: string; fileId: string; revisionId: string }
    ): Promise<CollaborationResult<{ opened: boolean; saved: boolean }>> {
      const cached = await fetchToCache(ctx, revisionPath(v), v.revisionId)
      if (!cached.ok) {
        return cached
      }
      if (!isSafeToOpen(cached.value.name)) {
        return { ok: true, value: { opened: false, saved: await saveCopy(ctx, cached.value) } }
      }
      const failure = await deps.openPath(cached.value.filePath)
      return failure
        ? collaborationFailure('OPEN_FAILED', 500)
        : { ok: true, value: { opened: true, saved: false } }
    },

    /** Opens a copy of a local file for review (never the file itself), or offers Save as. */
    async openLocal(
      ctx: Ctx,
      file: { filePath: string; name: string; key: string }
    ): Promise<CollaborationResult<{ opened: boolean; saved: boolean }>> {
      if (!isSafeToOpen(file.name)) {
        return { ok: true, value: { opened: false, saved: await saveCopy(ctx, file) } }
      }
      const target = cachedRevisionPath(deps.cacheRoot(), ctx.accountId, file.key, file.name)
      if (!target) {
        return collaborationFailure('INVALID_REQUEST', 400)
      }
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
      await copyFile(file.filePath, target)
      const failure = await deps.openPath(target)
      return failure
        ? collaborationFailure('OPEN_FAILED', 500)
        : { ok: true, value: { opened: true, saved: false } }
    },

    /** Access changed: this account's fetched copies go, and later opens ask the server again. */
    async clearAccountCache(accountId: string): Promise<void> {
      cacheGeneration++
      await rm(accountCacheRoot(deps.cacheRoot(), accountId), { recursive: true, force: true })
    },

    /** Sign-out or account switch: nothing another account fetched may stay on disk. */
    async clearCache(): Promise<void> {
      cacheGeneration++
      await rm(deps.cacheRoot(), { recursive: true, force: true })
    }
  }
}

export type CollaborationTransfers = ReturnType<typeof createCollaborationTransfers>
