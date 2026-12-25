import { describe, expect, it, vi } from 'vitest'
import { stringify } from 'yaml'
import { checkPublicMacCdnRelease, parsePublicMacCdnManifest } from './public-mac-cdn-release'
import { githubCopyOfPublicRelease, publicMacManifestProblem } from './public-mac-release'
import {
  DEFAULT_PUBLIC_UPDATE_CDN_URL,
  PUBLIC_CDN_RETRY_AFTER_MS,
  PublicUpdateOrigins,
  normalizeCdnBase,
  resolvePublicUpdateCdnBase
} from './public-update-origins'

vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

const CDN = 'https://downloads.example.test/releases/desktop'
const GITHUB_LATEST = 'https://api.github.com/repos/knotport-ai/knotport/releases/latest'
const SHA512 = `${'A'.repeat(85)}Q==`
const zip = (version: string): string => `Knotport-${version}-arm64-mac.zip`

function cdnManifest(version = '0.1.11', changes: Record<string, unknown> = {}): string {
  return stringify({
    version,
    files: [{ url: zip(version), sha512: SHA512, size: 279_310_874 }],
    path: zip(version),
    sha512: SHA512,
    releaseDate: '2026-12-25T08:00:00.000Z',
    ...changes
  })
}

function githubRelease(version: string): Response {
  const tag = `v${version}`
  const download = `https://github.com/knotport-ai/knotport/releases/download/${tag}`
  const asset = (name: string, size = 1000) => ({
    name,
    size,
    state: 'uploaded',
    browser_download_url: `${download}/${name}`
  })
  return Response.json({
    tag_name: tag,
    html_url: `https://github.com/knotport-ai/knotport/releases/tag/${tag}`,
    draft: false,
    prerelease: false,
    published_at: '2026-12-25T08:00:00Z',
    body: '',
    assets: [asset(`Knotport-${version}-arm64.dmg`), asset(zip(version)), asset('latest-mac.yml')]
  })
}

type Route = (init?: RequestInit) => Response | Promise<Response>
function server(routes: Record<string, Route>) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const route = routes[String(input)]
    if (!route) {
      throw new TypeError(`unexpected request ${String(input)}`)
    }
    return route(init)
  })
}
const timeout = (): never => {
  throw new DOMException('The operation timed out.', 'TimeoutError')
}
const dnsFailure = (): never => {
  throw new TypeError('fetch failed: getaddrinfo ENOTFOUND downloads.example.test')
}

describe('update CDN feed URL', () => {
  it.each([
    [`${CDN}/`, CDN],
    [' https://downloads.example.test ', 'https://downloads.example.test'],
    ['http://downloads.example.test/releases', null],
    ['https://user:pass@downloads.example.test/releases', null],
    ['https://downloads.example.test/releases?token=1', null],
    ['not a url', null],
    ['', null]
  ])('normalizes %j to %j', (value, expected) => {
    expect(normalizeCdnBase(value)).toBe(expected)
  })

  it('uses the built-in CDN unless a build or the user turns it off', () => {
    const resolve = (
      env: Record<string, string>,
      buildValue: string | null,
      officialBuild = true
    ) => resolvePublicUpdateCdnBase({ env, buildValue, officialBuild })
    expect(resolve({}, null)).toBe(DEFAULT_PUBLIC_UPDATE_CDN_URL)
    expect(resolve({}, `${CDN}/`)).toBe(CDN)
    expect(resolve({}, 'off')).toBeNull()
    expect(resolve({ KNOTPORT_UPDATE_CDN_URL: 'off' }, CDN)).toBeNull()
    expect(resolve({ KNOTPORT_UPDATE_CDN_URL: 'FALSE' }, null)).toBeNull()
  })

  it('lets only contributor builds point the CDN elsewhere at runtime', () => {
    const env = { KNOTPORT_UPDATE_CDN_URL: 'https://staging.example.test/desktop' }
    expect(resolvePublicUpdateCdnBase({ env, buildValue: null, officialBuild: true })).toBe(
      DEFAULT_PUBLIC_UPDATE_CDN_URL
    )
    expect(resolvePublicUpdateCdnBase({ env, buildValue: null, officialBuild: false })).toBe(
      'https://staging.example.test/desktop'
    )
  })
})

describe('update CDN manifest', () => {
  it('becomes a CDN release pinned to the exact archive bytes', () => {
    expect(parsePublicMacCdnManifest(CDN, cdnManifest())).toEqual({
      version: '0.1.11',
      origin: 'cdn',
      releaseUrl: 'https://github.com/knotport-ai/knotport/releases/tag/v0.1.11',
      installerUrl: `${CDN}/Knotport-0.1.11-arm64.dmg`,
      feedUrl: CDN,
      releasedAt: Date.parse('2026-12-25T08:00:00.000Z'),
      summary: undefined,
      zip: { name: zip('0.1.11'), size: 279_310_874, sha512: SHA512 }
    })
  })

  it.each([
    ['a prerelease', cdnManifest('0.1.11-rc.1')],
    [
      'another archive',
      cdnManifest('0.1.11', { files: [{ url: 'x.zip', sha512: SHA512, size: 1 }] })
    ],
    ['a second archive', cdnManifest('0.1.11', { files: [{}, {}] })],
    ['no size', cdnManifest('0.1.11', { files: [{ url: zip('0.1.11'), sha512: SHA512 }] })],
    [
      'a malformed digest',
      cdnManifest('0.1.11', { files: [{ url: zip('0.1.11'), sha512: 'x', size: 1 }] })
    ],
    ['a conflicting digest', cdnManifest('0.1.11', { sha512: `${'B'.repeat(85)}Q==` })],
    ['a conflicting path', cdnManifest('0.1.11', { path: 'other.zip' })],
    ['invalid YAML', 'version: [unclosed'],
    ['an HTML error page', '<html><body>Not found</body></html>']
  ])('rejects %s', (_, text) => {
    expect(parsePublicMacCdnManifest(CDN, text)).toBeNull()
  })

  it('reads the manifest without cookies or redirects and classifies failures', async () => {
    const ok = server({ [`${CDN}/latest-mac.yml`]: () => new Response(cdnManifest()) })
    expect(await checkPublicMacCdnRelease(CDN, '0.1.10', ok)).toMatchObject({ kind: 'available' })
    expect(ok.mock.calls[0][1]).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(await checkPublicMacCdnRelease(CDN, '0.1.11', ok)).toEqual({ kind: 'current' })
    for (const [route, reason] of [
      [() => new Response('missing', { status: 404 }), 'http'],
      [() => new Response('bad gateway', { status: 502 }), 'http'],
      [timeout, 'timeout'],
      [dnsFailure, 'unreachable'],
      [() => new Response('x'.repeat(70 * 1024)), 'manifest']
    ] as const) {
      const request = server({ [`${CDN}/latest-mac.yml`]: route })
      expect(await checkPublicMacCdnRelease(CDN, '0.1.10', request)).toEqual({
        kind: 'unavailable',
        reason
      })
    }
  })

  it('requires electron-updater’s manifest to carry the archive digest the CDN promised', () => {
    const release = parsePublicMacCdnManifest(CDN, cdnManifest())!
    const info = {
      version: '0.1.11',
      files: [{ url: zip('0.1.11'), size: 279_310_874, sha512: SHA512 }]
    }
    expect(publicMacManifestProblem(release, info)).toBeNull()
    const other = `${'C'.repeat(85)}Q==`
    expect(
      publicMacManifestProblem(release, { ...info, files: [{ ...info.files[0], sha512: other }] })
    ).toBe('archive-sha512')
  })

  it('maps a CDN release to the same release on GitHub', () => {
    const release = parsePublicMacCdnManifest(CDN, cdnManifest())!
    expect(githubCopyOfPublicRelease(release)).toMatchObject({
      origin: 'github',
      feedUrl: 'https://github.com/knotport-ai/knotport/releases/download/v0.1.11',
      installerUrl:
        'https://github.com/knotport-ai/knotport/releases/download/v0.1.11/Knotport-0.1.11-arm64.dmg',
      zip: release.zip
    })
  })
})

describe('public release origins', () => {
  const find = (origins: PublicUpdateOrigins, request: typeof fetch) =>
    origins.find('0.1.10', request, 'darwin', 'arm64')

  it('serves an update from the CDN without asking GitHub', async () => {
    const request = server({ [`${CDN}/latest-mac.yml`]: () => new Response(cdnManifest()) })
    const result = await find(new PublicUpdateOrigins(() => CDN), request)
    expect(result).toMatchObject({ kind: 'available', release: { origin: 'cdn', feedUrl: CDN } })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['times out', timeout],
    ['cannot resolve', dnsFailure],
    ['returns 404', () => new Response('missing', { status: 404 })],
    ['returns 503', () => new Response('unavailable', { status: 503 })],
    ['serves a broken manifest', () => new Response('<html></html>')]
  ])('falls back to GitHub Releases when the CDN %s', async (_, route) => {
    const request = server({
      [`${CDN}/latest-mac.yml`]: route,
      [GITHUB_LATEST]: () => githubRelease('0.1.11')
    })
    const result = await find(new PublicUpdateOrigins(() => CDN), request)
    expect(result).toMatchObject({
      kind: 'available',
      release: { feedUrl: 'https://github.com/knotport-ai/knotport/releases/download/v0.1.11' }
    })
    expect(result.kind === 'available' && result.release.origin).not.toBe('cdn')
  })

  it('goes straight to GitHub for an hour after a CDN failure', async () => {
    let now = 0
    const origins = new PublicUpdateOrigins(
      () => CDN,
      () => now
    )
    const request = server({
      [`${CDN}/latest-mac.yml`]: timeout,
      [GITHUB_LATEST]: () => githubRelease('0.1.11')
    })
    await find(origins, request)
    now = PUBLIC_CDN_RETRY_AFTER_MS - 1
    await find(origins, request)
    const cdnCalls = () => request.mock.calls.filter(([url]) => String(url).startsWith(CDN)).length
    expect(cdnCalls()).toBe(1)
    now = PUBLIC_CDN_RETRY_AFTER_MS
    await find(origins, request)
    expect(cdnCalls()).toBe(2)
  })

  it('never lets a CDN that is behind hide a newer GitHub release', async () => {
    const request = server({
      [`${CDN}/latest-mac.yml`]: () => new Response(cdnManifest('0.1.10')),
      [GITHUB_LATEST]: () => githubRelease('0.1.11')
    })
    expect(await find(new PublicUpdateOrigins(() => CDN), request)).toMatchObject({
      kind: 'available',
      release: { version: '0.1.11' }
    })
    const limited = server({
      [`${CDN}/latest-mac.yml`]: () => new Response(cdnManifest('0.1.10')),
      [GITHUB_LATEST]: () => new Response('limited', { status: 429 })
    })
    expect(await find(new PublicUpdateOrigins(() => CDN), limited)).toEqual({ kind: 'current' })
  })

  it('uses GitHub alone when the CDN is off or a caller reported it failing', async () => {
    const request = server({ [GITHUB_LATEST]: () => githubRelease('0.1.11') })
    await find(new PublicUpdateOrigins(() => null), request)
    const reported = new PublicUpdateOrigins(() => CDN)
    reported.recordCdnFailure('manifest-check')
    await find(reported, request)
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([GITHUB_LATEST, GITHUB_LATEST])
  })

  it('refuses unsupported Macs before any request', async () => {
    const request = server({})
    expect(
      await new PublicUpdateOrigins(() => CDN).find('0.1.10', request, 'darwin', 'x64')
    ).toEqual({
      kind: 'unsupported'
    })
    expect(request).not.toHaveBeenCalled()
  })
})
