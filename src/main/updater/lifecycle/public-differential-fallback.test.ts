import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'

type DifferentialDownload = (
  file: { url: URL; info: { url: string; sha512: string; size: number } },
  options: unknown,
  destination: string,
  provider: unknown,
  previousArchive: string
) => Promise<boolean>

// The shipped library, patched as in the app: its fallback decides whether an update still arrives.
const {
  AppUpdater
}: {
  AppUpdater: { prototype: { differentialDownloadInstaller: DifferentialDownload } }
} = createRequire(import.meta.url)('electron-updater/out/AppUpdater')

const FEED = 'https://downloads.example.test'
const NEW_BLOCKMAP = `${FEED}/new.zip.blockmap`
const OLD_BLOCKMAP = `${FEED}/old.zip.blockmap`

let cacheDir = ''

afterEach(async () => {
  await rm(cacheDir, { recursive: true, force: true })
})

/** Resolves true when the caller must download the whole archive instead. */
async function needsFullDownload(downloadToBuffer: (url: URL) => Promise<Buffer>) {
  cacheDir = await mkdtemp(join(tmpdir(), 'knotport-differential-'))
  await writeFile(join(cacheDir, 'update.zip'), 'previous archive')
  const file = { url: 'new.zip', sha512: 'digest', size: 7 }
  return AppUpdater.prototype.differentialDownloadInstaller.call(
    {
      _testOnlyOptions: null,
      _logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      app: { version: '0.1.10' },
      previousBlockmapBaseUrlOverride: null,
      downloadedUpdateHelper: { cacheDir, cacheDirForPendingUpdate: join(cacheDir, 'pending') },
      httpExecutor: { downloadToBuffer },
      listenerCount: () => 0
    },
    { url: new URL(`${FEED}/new.zip`), info: file },
    {
      requestHeaders: {},
      updateInfoAndProvider: {
        info: { version: '0.1.11' },
        provider: { getBlockMapFiles: () => [new URL(OLD_BLOCKMAP), new URL(NEW_BLOCKMAP)] }
      }
    },
    join(cacheDir, 'new.zip'),
    { isUseMultipleRangeRequest: false },
    'update.zip'
  )
}

describe('a differential public Mac download', () => {
  it('falls back to the whole archive when the previous blockmap is gone', async () => {
    const requested: string[] = []
    const full = await needsFullDownload(async (url) => {
      requested.push(url.href)
      if (url.href === NEW_BLOCKMAP) {
        return gzipSync(JSON.stringify({ version: '2', files: [] }))
      }
      throw Object.assign(new Error('404 Not Found'), { code: 'HTTP_ERROR_404' })
    })
    expect(full).toBe(true)
    expect(requested).toEqual([NEW_BLOCKMAP, OLD_BLOCKMAP])
  })

  it('falls back to the whole archive when a blockmap is unreadable', async () => {
    await expect(needsFullDownload(async () => Buffer.from('not a blockmap'))).resolves.toBe(true)
  })
})
