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

describe('shared space file transfers', () => {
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
})
