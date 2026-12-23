import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cachedRevisionPath,
  contentDispositionName,
  createCollaborationTransfers,
  isSafeToOpen
} from './collaboration-file-transfers'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'collab-transfer-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('shared file transfers', () => {
  it('keeps server-named downloads inside the per-account cache', () => {
    const root = path.join(dir, 'cache')
    for (const header of [
      'attachment; filename="../../.ssh/authorized_keys"',
      "attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd",
      'attachment; filename=".."',
      'attachment; filename="C:\\\\Windows\\\\evil.exe"'
    ]) {
      const name = contentDispositionName(header, 'download')
      expect(name).not.toMatch(/[\\/]/)
      const target = cachedRevisionPath(root, 'acct_a', 'rev-1', name)
      expect(target?.startsWith(path.join(root) + path.sep)).toBe(true)
    }
    expect(cachedRevisionPath(root, 'acct_a', '../escape', 'a.txt')).toBeNull()
    expect(contentDispositionName("attachment; filename*=UTF-8''QA%20checklist.pdf", 'x')).toBe(
      'QA checklist.pdf'
    )
  })

  it('caches a preview without asking for a save path or opening another app', async () => {
    const chooseSavePath = vi.fn()
    const openPath = vi.fn()
    const transfers = createCollaborationTransfers({
      fetch: async () =>
        new Response('Synthetic memo', {
          headers: { 'content-disposition': 'attachment; filename="memo.md"' }
        }),
      cacheRoot: () => dir,
      chooseSavePath,
      openPath
    })
    const result = await transfers.preview(
      {
        accountId: 'acct_a',
        senderId: 1,
        withAuth: async (call) => ({
          status: 'ok',
          value: await call({
            baseUrl: 'https://example.test',
            accessToken: 'fixture-auth'
          })
        })
      },
      { spaceId: 'space-a', fileId: 'file-a', revisionId: 'rev-a' }
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.filePath).toBe(cachedRevisionPath(dir, 'acct_a', 'rev-a', 'memo.md'))
      expect(await readFile(result.value.filePath, 'utf8')).toBe('Synthetic memo')
    }
    expect(chooseSavePath).not.toHaveBeenCalled()
    expect(openPath).not.toHaveBeenCalled()
  })

  it('launches only document and media types; anything runnable goes through Save as', () => {
    expect(isSafeToOpen('QA checklist.pdf')).toBe(true)
    expect(isSafeToOpen('notes.MD')).toBe(true)
    for (const name of [
      'setup.command',
      'run.sh',
      'app.exe',
      'page.html',
      'image.svg',
      'x.app',
      'noext'
    ]) {
      expect(isSafeToOpen(name)).toBe(false)
    }
  })

  function memoTransfers(root: string, beforeReply: () => Promise<void> = async () => {}) {
    return createCollaborationTransfers({
      fetch: async () => {
        await beforeReply()
        return new Response('Synthetic memo', {
          headers: { 'content-disposition': 'attachment; filename="memo.md"' }
        })
      },
      cacheRoot: () => root,
      chooseSavePath: vi.fn(),
      openPath: vi.fn()
    })
  }
  const as = (accountId: string) => ({
    accountId,
    senderId: 1,
    withAuth: async <T>(
      call: (auth: { baseUrl: string; accessToken: string }) => Promise<T>
    ): Promise<{ status: 'ok'; value: T }> => ({
      status: 'ok',
      value: await call({ baseUrl: 'https://example.test', accessToken: 'fixture-auth' })
    })
  })
  const revision = { spaceId: 'space-a', fileId: 'file-a', revisionId: 'rev-a' }

  it('clears the fetched copies of one account and leaves the other account alone', async () => {
    const transfers = memoTransfers(dir)
    await transfers.preview(as('acct_a'), revision)
    await transfers.preview(as('acct_b'), revision)
    await transfers.clearAccountCache('acct_a')
    const copyOf = (accountId: string): Promise<string> =>
      readFile(cachedRevisionPath(dir, accountId, 'rev-a', 'memo.md') ?? '', 'utf8')
    await expect(copyOf('acct_a')).rejects.toThrow()
    expect(await copyOf('acct_b')).toBe('Synthetic memo')
  })

  it('keeps nothing from a fetch that access was withdrawn during', async () => {
    const transfers = memoTransfers(dir, () => transfers.clearAccountCache('acct_a'))
    expect(await transfers.preview(as('acct_a'), revision)).toEqual({
      ok: false,
      error: expect.objectContaining({ code: 'ACCESS_CHANGED', status: 403 })
    })
    const target = cachedRevisionPath(dir, 'acct_a', 'rev-a', 'memo.md') ?? ''
    await expect(readFile(target)).rejects.toThrow()
  })
})
