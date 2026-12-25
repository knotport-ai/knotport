import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stringify } from 'yaml'
import { installedBlockmapBuilder } from './public-mac-blockmap.mjs'
import {
  IMMUTABLE_CACHE_CONTROL,
  MANIFEST_CACHE_CONTROL,
  classifyReleaseFile,
  parseFeedUrl,
  planReleaseSync,
  releaseBuildFeedUrl,
  releaseFileNames
} from './public-release-r2-plan.mjs'
import {
  WRANGLER_MAX_BYTES,
  assertMatchesGitHub,
  syncReleaseToR2,
  uploadCommand
} from './public-release-r2-sync.mjs'

const version = '0.1.11'
const feedUrl = 'https://downloads.example.test/releases/desktop'
const directories = []
afterEach(() => {
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function releaseDirectory() {
  const dir = mkdtempSync(join(tmpdir(), 'knotport-r2-sync-'))
  directories.push(dir)
  const zip = `Knotport-${version}-arm64-mac.zip`
  const archive = Buffer.from('synthetic signed archive')
  writeFileSync(join(dir, zip), archive)
  await installedBlockmapBuilder()(join(dir, zip), 'gzip', join(dir, `${zip}.blockmap`))
  const sha512 = createHash('sha512').update(archive).digest('base64')
  writeFileSync(
    join(dir, 'latest-mac.yml'),
    stringify({ version, files: [{ url: zip, sha512, size: archive.length }], path: zip, sha512 })
  )
  writeFileSync(join(dir, `Knotport-${version}-arm64.dmg`), 'synthetic disk image')
  writeFileSync(join(dir, `Knotport-${version}-amd64.deb`), 'synthetic package')
  writeFileSync(join(dir, 'latest-android.json'), JSON.stringify({ version }))
  writeFileSync(join(dir, 'Knotport-0.1.10-arm64-mac.zip'), 'older release')
  writeFileSync(join(dir, 'notes.txt'), 'not a release file')
  return dir
}

/** An in-memory bucket behind its public custom domain. */
function bucketFixture({ live = null, tamper = () => {} } = {}) {
  const objects = new Map()
  if (live) {
    objects.set('releases/desktop/latest-mac.yml', {
      body: Buffer.from(stringify({ version: live })),
      contentType: 'text/yaml; charset=utf-8',
      cacheControl: MANIFEST_CACHE_CONTROL
    })
  }
  const run = vi.fn((program, args) => {
    const flag = (name) => args[args.indexOf(name) + 1]
    const key = args[args.indexOf('put') + 1].replace(/^[^/]+\//, '')
    objects.set(key, {
      body: readFileSync(flag('--file')),
      contentType: flag('--content-type'),
      cacheControl: flag('--cache-control')
    })
  })
  const request = vi.fn(async (url, init) => {
    expect(init?.method ?? 'GET').toBe('GET')
    const { hostname, pathname } = new URL(url)
    if (hostname === 'api.github.com') {
      return Response.json({ assets: [] })
    }
    const object = objects.get(pathname.slice(1))
    if (!object) {
      return new Response('missing', { status: 404 })
    }
    const served = { ...object, headers: {} }
    tamper(served, pathname)
    return new Response(served.body, {
      headers: {
        'content-length': String(served.body.length),
        'content-type': served.contentType,
        'cache-control': served.cacheControl,
        ...served.headers
      }
    })
  })
  return { objects, run, request }
}

const options = (dir, extra = {}) => ({
  directory: dir,
  version,
  feedUrl,
  bucket: 'knotport-downloads',
  backend: 'wrangler',
  promote: true,
  dryRun: false,
  ...extra
})

describe('R2 release mirror plan', () => {
  it.each([
    ['latest-mac.yml', MANIFEST_CACHE_CONTROL, 'text/yaml; charset=utf-8'],
    ['latest-android.json', MANIFEST_CACHE_CONTROL, 'application/json'],
    ['Knotport-0.1.11-arm64.dmg', IMMUTABLE_CACHE_CONTROL, 'application/x-apple-diskimage'],
    ['Knotport-0.1.11-arm64-mac.zip', IMMUTABLE_CACHE_CONTROL, 'application/zip'],
    ['Knotport-0.1.11-arm64-mac.zip.blockmap', IMMUTABLE_CACHE_CONTROL, 'application/octet-stream'],
    ['Knotport-0.1.11-amd64.deb', IMMUTABLE_CACHE_CONTROL, 'application/vnd.debian.binary-package'],
    ['Knotport-0.1.11-x64.AppImage', IMMUTABLE_CACHE_CONTROL, 'application/octet-stream'],
    ['Knotport-0.1.11.apk', IMMUTABLE_CACHE_CONTROL, 'application/vnd.android.package-archive']
  ])('serves %s with %s', (name, cacheControl, contentType) => {
    expect(classifyReleaseFile(name)).toMatchObject({ cacheControl, contentType })
  })

  it('refuses files outside the release types', () => {
    expect(classifyReleaseFile('notes.txt')).toBeNull()
    expect(classifyReleaseFile('.env')).toBeNull()
  })

  it.each([
    'http://downloads.example.test/releases',
    'https://user:secret@downloads.example.test/releases',
    'https://downloads.example.test/releases?token=1',
    'not a url'
  ])('rejects the feed URL %s', (value) => {
    expect(() => parseFeedUrl(value)).toThrow(/feed URL/)
  })

  it('maps the feed URL path to the bucket prefix', () => {
    expect(parseFeedUrl(`${feedUrl}/`)).toEqual({ base: feedUrl, prefix: 'releases/desktop' })
  })

  it('checks the feed a release build embeds before the build starts', () => {
    expect(releaseBuildFeedUrl(undefined)).toBeUndefined()
    expect(releaseBuildFeedUrl('  ')).toBeUndefined()
    expect(releaseBuildFeedUrl(' OFF ')).toBe('off')
    expect(releaseBuildFeedUrl(`${feedUrl}/`)).toBe(feedUrl)
    expect(() => releaseBuildFeedUrl('http://downloads.example.test/releases')).toThrow(/feed URL/)
  })

  it('takes this version’s files and the manifests, and requires the whole Mac set', () => {
    const names = [
      'Knotport-0.1.11-arm64.dmg',
      'Knotport-0.1.11-arm64-mac.zip',
      'Knotport-0.1.11-arm64-mac.zip.blockmap',
      'latest-mac.yml',
      'Knotport-0.1.11-amd64.deb',
      'latest-android.json',
      'Knotport-0.1.10-arm64-mac.zip',
      'notes.txt'
    ]
    expect(releaseFileNames(names, version)).toEqual([
      'Knotport-0.1.11-amd64.deb',
      'Knotport-0.1.11-arm64-mac.zip',
      'Knotport-0.1.11-arm64-mac.zip.blockmap',
      'Knotport-0.1.11-arm64.dmg',
      'latest-android.json',
      'latest-mac.yml'
    ])
    expect(() =>
      releaseFileNames(
        names.filter((name) => !name.endsWith('.blockmap')),
        version
      )
    ).toThrow(/Missing release files: Knotport-0.1.11-arm64-mac.zip.blockmap/)
    expect(() => releaseFileNames(names, '0.1.11-rc.1')).toThrow(/stable version/)
  })

  it('uploads downloads before manifests and stages only downloads without promotion', () => {
    const files = releaseFileNames(
      [
        'latest-mac.yml',
        'Knotport-0.1.11-arm64-mac.zip.blockmap',
        'Knotport-0.1.11-arm64.dmg',
        'Knotport-0.1.11-arm64-mac.zip'
      ],
      version
    ).map((name) => ({ name, path: name, size: 1, sha256: 'x' }))
    const keys = planReleaseSync({ files, prefix: 'releases/desktop' }).map((entry) => entry.key)
    expect(keys).toEqual([
      'releases/desktop/Knotport-0.1.11-arm64-mac.zip',
      'releases/desktop/Knotport-0.1.11-arm64-mac.zip.blockmap',
      'releases/desktop/Knotport-0.1.11-arm64.dmg',
      'releases/desktop/latest-mac.yml'
    ])
    expect(
      planReleaseSync({ files, prefix: 'releases/desktop', promote: false }).map((e) => e.kind)
    ).toEqual(['immutable', 'immutable', 'immutable'])
  })

  it('builds wrangler and S3 uploads that carry the headers and no credentials', () => {
    const entry = {
      name: 'Knotport-0.1.11-arm64-mac.zip',
      key: 'releases/desktop/Knotport-0.1.11-arm64-mac.zip',
      path: '/release/Knotport-0.1.11-arm64-mac.zip',
      size: 10,
      sha256: 'ab',
      ...classifyReleaseFile('Knotport-0.1.11-arm64-mac.zip')
    }
    const [program, args] = uploadCommand(entry, { backend: 'wrangler', bucket: 'b' })
    expect([program, ...args]).toEqual([
      'npx',
      'wrangler',
      'r2',
      'object',
      'put',
      'b/releases/desktop/Knotport-0.1.11-arm64-mac.zip',
      '--file',
      '/release/Knotport-0.1.11-arm64-mac.zip',
      '--content-type',
      'application/zip',
      '--cache-control',
      IMMUTABLE_CACHE_CONTROL,
      '--remote'
    ])
    expect(() =>
      uploadCommand(
        { ...entry, size: WRANGLER_MAX_BYTES + 1 },
        { backend: 'wrangler', bucket: 'b' }
      )
    ).toThrow(/--backend s3/)
    const endpoint = 'https://account.r2.cloudflarestorage.com'
    const [aws, s3] = uploadCommand(entry, { backend: 's3', bucket: 'b', endpoint })
    expect(aws).toBe('aws')
    expect(s3).toEqual(expect.arrayContaining(['--cache-control', IMMUTABLE_CACHE_CONTROL]))
    expect(s3).toEqual(expect.arrayContaining(['--metadata', 'sha256=ab', '--endpoint-url']))
    expect(s3.join(' ')).not.toMatch(/secret|token|key-id/i)
    expect(() => uploadCommand(entry, { backend: 's3', bucket: 'b' })).toThrow(/--endpoint/)
    expect(() => uploadCommand(entry, { backend: 'ftp', bucket: 'b' })).toThrow(/--backend/)
  })
})

describe('R2 release mirror', () => {
  it('makes no network calls and uploads nothing in a dry run', async () => {
    const dir = await releaseDirectory()
    const { run, request } = bucketFixture()
    const log = vi.fn()
    const result = await syncReleaseToR2(options(dir, { dryRun: true }), { run, request, log })
    expect(result.plan.map((entry) => entry.name)).toEqual([
      'Knotport-0.1.11-amd64.deb',
      'Knotport-0.1.11-arm64-mac.zip',
      'Knotport-0.1.11-arm64-mac.zip.blockmap',
      'Knotport-0.1.11-arm64.dmg',
      'latest-android.json',
      'latest-mac.yml'
    ])
    expect(run).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
    expect(log.mock.calls.at(-1)[0]).toMatch(/Dry run: 6 objects/)
  })

  it('uploads, verifies each public object and skips unchanged downloads on a rerun', async () => {
    const dir = await releaseDirectory()
    const bucket = bucketFixture({ live: '0.1.10' })
    const deps = { run: bucket.run, request: bucket.request, log: vi.fn() }
    const first = await syncReleaseToR2(options(dir), deps)
    expect(first.uploaded).toHaveLength(6)
    expect(first.uploaded.at(-1)).toBe('releases/desktop/latest-mac.yml')
    expect(bucket.objects.get('releases/desktop/latest-mac.yml').cacheControl).toBe(
      MANIFEST_CACHE_CONTROL
    )
    bucket.run.mockClear()
    const second = await syncReleaseToR2(options(dir), deps)
    expect(second.skipped).toHaveLength(4)
    expect(second.uploaded).toEqual([
      'releases/desktop/latest-android.json',
      'releases/desktop/latest-mac.yml'
    ])
    expect(bucket.run).toHaveBeenCalledTimes(2)
  })

  it('refuses to roll the live feed back to an older version', async () => {
    const dir = await releaseDirectory()
    const bucket = bucketFixture({ live: '0.1.12' })
    await expect(
      syncReleaseToR2(options(dir), { run: bucket.run, request: bucket.request, log: vi.fn() })
    ).rejects.toThrow(/already offers 0.1.12/)
    expect(bucket.run).not.toHaveBeenCalled()
  })

  it.each([
    ['changed bytes', (object) => (object.body = Buffer.from(`${object.body}!`)), /content length/],
    [
      'a compressed blockmap',
      (object) => (object.headers['content-encoding'] = 'gzip'),
      /encoding/
    ],
    ['a short cache', (object) => (object.cacheControl = 'max-age=60'), /cache-control/]
  ])('stops when the public object has %s', async (_, change, error) => {
    const dir = await releaseDirectory()
    const bucket = bucketFixture({
      tamper: (object, path) => path.endsWith('.blockmap') && change(object)
    })
    await expect(
      syncReleaseToR2(options(dir), { run: bucket.run, request: bucket.request, log: vi.fn() })
    ).rejects.toThrow(error)
    expect([...bucket.objects.keys()].some((key) => key.endsWith('latest-mac.yml'))).toBe(false)
  })

  it('refuses a release whose feed does not describe its archive', async () => {
    const dir = await releaseDirectory()
    writeFileSync(join(dir, `Knotport-${version}-arm64-mac.zip`), 'tampered archive bytes')
    const bucket = bucketFixture()
    await expect(
      syncReleaseToR2(options(dir, { dryRun: true }), { ...bucket, log: vi.fn() })
    ).rejects.toThrow(/does not describe/)
  })

  it('matches local files to the GitHub release assets', async () => {
    const files = [{ name: 'latest-mac.yml', size: 3, sha256: 'aa' }]
    const github = (asset) => async () => Response.json({ assets: [asset] })
    await assertMatchesGitHub(
      version,
      files,
      github({ name: 'latest-mac.yml', size: 3, digest: 'sha256:aa' })
    )
    await expect(
      assertMatchesGitHub(
        version,
        files,
        github({ name: 'latest-mac.yml', size: 3, digest: 'sha256:bb' })
      )
    ).rejects.toThrow(/differs from the GitHub release/)
  })
})
