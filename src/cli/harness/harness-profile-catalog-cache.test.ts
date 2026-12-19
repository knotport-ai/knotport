import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUNDLED_HARNESS_PROFILE_CATALOG } from '../../shared/harness/harness-profile-catalog'
import {
  HARNESS_PROFILE_FEED_ENV,
  harnessProfileCachePath,
  loadHarnessProfileCatalog
} from './harness-profile-catalog-cache'

const FEED = 'https://feed.example.invalid/harness-profiles.jsonc'
const START = Date.UTC(2026, 11, 18, 9, 0, 0)

function feedDocument(overrides: { model: string; profile: string }[] = []): string {
  return JSON.stringify({
    ...BUNDLED_HARNESS_PROFILE_CATALOG,
    refresh: { url: FEED, ttlSeconds: 3600 },
    overrides
  })
}

function answer(status: number, body = '', etag?: string): Response {
  return new Response(status === 304 ? null : body, {
    status,
    headers: etag ? { etag } : {}
  })
}

describe('loadHarnessProfileCatalog', () => {
  let dir: string
  let cachePath: string
  let now: number
  const env = { [HARNESS_PROFILE_FEED_ENV]: FEED }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'harness-profile-'))
    cachePath = harnessProfileCachePath(dir)
    now = START
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const load = (fetchImpl: typeof fetch, force = false) =>
    loadHarnessProfileCatalog({ cachePath, fetch: fetchImpl, now: () => now, env, force })

  it('fetches, caches and then serves the copy within its TTL without a request', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      answer(200, feedDocument([{ model: 'alpha-1', profile: 'guided' }]), '"v1"')
    )
    const first = await load(fetchImpl)
    expect(first.refresh.outcome).toBe('updated')
    expect(first.snapshot).toMatchObject({
      origin: 'user-cache',
      updatedAt: new Date(START).toISOString()
    })
    expect(first.snapshot.document.overrides).toHaveLength(1)

    now = START + 60_000
    const second = await load(fetchImpl)
    expect(second.refresh.outcome).toBe('cache-fresh')
    expect(second.snapshot.document.overrides).toHaveLength(1)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('re-checks an expired copy with its ETag and keeps it on 304', async () => {
    await load(vi.fn<typeof fetch>(async () => answer(200, feedDocument(), '"v1"')))
    now = START + 3_600_000 + 1
    const fetchImpl = vi.fn<typeof fetch>(async () => answer(304))
    const result = await load(fetchImpl)
    expect(result.refresh.outcome).toBe('not-modified')
    expect(result.snapshot.updatedAt).toBe(new Date(now).toISOString())
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ 'if-none-match': '"v1"' })
  })

  it('keeps serving the cached copy, marked stale, while offline', async () => {
    await load(
      vi.fn<typeof fetch>(async () =>
        answer(200, feedDocument([{ model: 'a', profile: 'guided' }]))
      )
    )
    now = START + 7_200_000
    const result = await load(
      vi.fn<typeof fetch>(async () => {
        throw new TypeError('fetch failed')
      })
    )
    expect(result.refresh).toMatchObject({ outcome: 'offline', error: 'fetch failed' })
    expect(result.snapshot).toMatchObject({ origin: 'user-cache', stale: true })
    expect(result.snapshot.document.overrides).toHaveLength(1)
  })

  it('serves the bundled copy when offline with nothing cached', async () => {
    const result = await load(vi.fn<typeof fetch>(async () => answer(503)))
    expect(result.refresh.outcome).toBe('offline')
    expect(result.snapshot.origin).toBe('bundled')
  })

  it('rejects a malformed feed and keeps the last good copy', async () => {
    await load(
      vi.fn<typeof fetch>(async () =>
        answer(200, feedDocument([{ model: 'a', profile: 'guided' }]))
      )
    )
    const result = await load(
      vi.fn<typeof fetch>(async () => answer(200, '{ "version": 9 }')),
      true
    )
    expect(result.refresh.outcome).toBe('rejected')
    expect(result.snapshot.document.overrides).toHaveLength(1)
    expect(JSON.parse(await readFile(cachePath, 'utf8')).document.overrides).toHaveLength(1)
  })

  it('refreshes a fresh copy when forced', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => answer(200, feedDocument()))
    await load(fetchImpl)
    await load(fetchImpl, true)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('never fetches when refreshing is turned off', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const result = await loadHarnessProfileCatalog({
      cachePath,
      fetch: fetchImpl,
      env: { [HARNESS_PROFILE_FEED_ENV]: 'off' },
      force: true
    })
    expect(result.refresh).toEqual({ outcome: 'disabled', url: null })
    expect(result.snapshot.origin).toBe('bundled')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('ignores an unreadable cache file', async () => {
    await writeFile(cachePath, 'not json')
    const result = await loadHarnessProfileCatalog({
      cachePath,
      env: { [HARNESS_PROFILE_FEED_ENV]: 'off' }
    })
    expect(result.snapshot.origin).toBe('bundled')
  })
})
