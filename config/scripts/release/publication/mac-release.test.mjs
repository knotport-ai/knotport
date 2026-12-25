import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { signMacApp } from '../../desktop-distribution/macos/sign-mac-app.mjs'
import {
  compiledRequirement,
  publicBundleId,
  requirements,
  selectIdentity
} from './mac-signing-policy.mjs'
import {
  assetNames,
  checkPreviousRelease,
  publishRelease,
  validateProtocol,
  verifyDownloads
} from './public-mac-publication.mjs'
import { assertEquivalent, validateSignature } from './verify-mac-signatures.mjs'
import { publicMacUpdateConfig } from './public-mac-update-config.cjs'

const team = 'TESTTEAM01'
const name = `Developer ID Application: Fixture (${team})`
const first = 'A'.repeat(40)
const second = 'B'.repeat(40)
const listing = `  1) ${first} "${name}"\n  2) ${second} "${name}"\n  2 valid identities found`

describe('public signing', () => {
  it.each(['-', '', undefined, 'Unknown', first.slice(0, 12)])(
    'rejects missing or invalid selection %s',
    (value) => {
      expect(() => selectIdentity(value, listing, team)).toThrow(/Developer ID/)
    }
  )
  it('reports both candidates, requires an explicit pin and checks team membership', () => {
    expect(() => selectIdentity(name, listing, team)).toThrow(
      `${first}, ${second}. Pin a specific 40-hex SHA-1`
    )
    expect(selectIdentity(second.toLowerCase(), listing, team).hash).toBe(second)
    expect(selectIdentity(name, listing.split('\n')[0], team).hash).toBe(first)
    expect(() => selectIdentity(first, listing, 'OTHER')).toThrow(/APPLE_TEAM_ID/)
    expect(publicMacUpdateConfig().dmg.sign).toBe(true)
  })

  const { current, legacy } = requirements(publicBundleId, team)
  const output = `Identifier=${publicBundleId}\nTeamIdentifier=${team}\nTimestamp=now\nCDHash=${first}\ndesignated => ${current}`
  it.runIf(process.platform === 'darwin')(
    'round-trips both requirements through the system compiler',
    () => {
      for (const expression of [current, legacy]) {
        const compiled = compiledRequirement(expression)
        expect(compiledRequirement(compiled)).toBe(compiled)
        expect([expression, expression.replace(`"${team}"`, team)]).toContain(compiled)
      }
    }
  )
  it('sets the designated requirement only on the signed bundle', async () => {
    const app = 'Knotport.app'
    const sign = vi.fn()
    await signMacApp({ app, designatedRequirement: current }, { sign, retry: (task) => task() })
    const { optionsForFile } = sign.mock.calls[0][0]
    expect(optionsForFile(app).requirements).toBe(`=designated => ${current}`)
    expect(optionsForFile('ShipIt')?.requirements).toBeUndefined()
    expect(current).toContain('identifier "ai.knotport.app" and anchor apple generic')
    expect(current).toContain(`certificate leaf[subject.OU] = "${team}"`)
    expect(legacy).toContain('100.6.1.9] /* exists */ or certificate 1')
    expect(validateSignature(output, team, current).dr).toBe(current)
  })
  it.each([
    output.replace(current, legacy),
    output.replace('Timestamp=', 'Signed='),
    output.replace(team, 'OTHER'),
    `${output}\nSignature=adhoc`
  ])('rejects drift and untrusted signatures', (value) => {
    expect(() => validateSignature(value, team, current)).toThrow()
  })
  it('rejects binary or CDHash drift and missing nested binaries', () => {
    const original = new Map([['ShipIt', { digest: 'one', cdHash: 'a' }]])
    for (const changed of [
      new Map(),
      new Map([['ShipIt', { digest: 'one', cdHash: 'b' }]]),
      new Map([['ShipIt', { digest: 'two', cdHash: 'a' }]])
    ]) {
      expect(() => assertEquivalent(original, changed)).toThrow()
    }
  })
})

const version = '1.2.3'
const assets = assetNames(version).map((name) => ({
  name,
  path: `fixture/${name}`,
  size: name.length,
  digest: `sha256:${createHash('sha256').update(name).digest('hex')}`
}))
const draft = {
  id: 7,
  tag_name: `v${version}`,
  draft: true,
  prerelease: false,
  assets: assets.map((asset) => ({ ...asset, state: 'uploaded' }))
}

const head = 'a'.repeat(40)
const previousVersion = '1.2.2'
const previous = { id: 6, tag_name: `v${previousVersion}`, draft: false, prerelease: false }
const reference = { ref: `refs/tags/v${version}`, object: { type: 'commit', sha: head } }

function fixture(
  uploaded,
  failUpload = false,
  { initialRef = reference, finalRef = initialRef, finalLatest = previous } = {}
) {
  let uploadedAssets = false
  let published = false
  const gh = vi.fn((...args) => {
    const path = args[1]
    if (path.endsWith(`/git/ref/tags/v${version}`)) {
      return JSON.stringify(uploadedAssets ? finalRef : initialRef)
    }
    if (path.includes('/git/tags/')) {
      return JSON.stringify({ sha: path.split('/').pop(), object: reference.object })
    }
    if (path.endsWith('/latest')) {
      return JSON.stringify(
        published ? { ...draft, draft: false } : uploadedAssets ? finalLatest : previous
      )
    }
    if (args.includes('POST')) {
      return JSON.stringify(draft)
    }
    if (args.includes('upload')) {
      if (failUpload) {
        throw new Error('Upload interrupted')
      }
      uploadedAssets = true
      return ''
    }
    if (args.includes('PATCH')) {
      published = true
      return JSON.stringify({ ...draft, draft: false })
    }
    return JSON.stringify(uploaded)
  })
  const request = vi.fn(async (url, init) => {
    expect(init.credentials).toBe('omit')
    const name = url.split('/').pop()
    return new Response(name, { headers: { 'Content-Length': String(name.length) } })
  })
  return { gh, request }
}

describe('draft publication', () => {
  it('publishes the differential update blockmap beside the archive, installer and feed', () => {
    expect(assetNames(version)).toEqual([
      'Knotport-1.2.3-arm64.dmg',
      'Knotport-1.2.3-arm64-mac.zip',
      'Knotport-1.2.3-arm64-mac.zip.blockmap',
      'latest-mac.yml'
    ])
  })
  it('verifies the whole draft before one Latest transition, then reads every download', async () => {
    const { gh, request } = fixture(draft)
    await publishRelease(version, head, assets, previousVersion, gh, request)
    const calls = gh.mock.calls
    expect(calls[2]).toContain('draft=true')
    expect(calls[3].slice(-assets.length)).toEqual(assets.map((asset) => asset.path))
    expect(calls[4][1]).toMatch(/releases\/7$/)
    expect(calls[5][1]).toMatch(/git\/ref\/tags\/v1\.2\.3$/)
    expect(calls[6][1]).toMatch(/releases\/latest$/)
    expect(calls[7]).toEqual(expect.arrayContaining(['PATCH', 'draft=false', 'make_latest=true']))
    expect(request).toHaveBeenCalledTimes(assets.length)
    expect(request.mock.calls.map(([url]) => url.split('/').pop())).toContain(
      'Knotport-1.2.3-arm64-mac.zip.blockmap'
    )
  })
  it.each(['main', 'refs/heads/v1.2.3', 'a'.repeat(12)])(
    'rejects ambiguous commit input %s before creating a draft',
    async (ref) => {
      const { gh, request } = fixture(draft)
      await expect(
        publishRelease(version, ref, assets, previousVersion, gh, request)
      ).rejects.toThrow(/exact HEAD/)
      expect(gh).not.toHaveBeenCalled()
    }
  )
  it('rejects a same-named branch even if its commit matches', async () => {
    const { gh, request } = fixture(draft, false, {
      initialRef: { ...reference, ref: 'refs/heads/v1.2.3' }
    })
    await expect(
      publishRelease(version, head, assets, previousVersion, gh, request)
    ).rejects.toThrow(/exact release tag/)
    expect(gh.mock.calls.some((call) => call.includes('POST'))).toBe(false)
  })
  const annotated = { ...reference, object: { type: 'tag', sha: 'b'.repeat(40) } }
  it('peels an annotated tag twice before publishing', async () => {
    const { gh, request } = fixture(draft, false, { initialRef: annotated })
    await publishRelease(version, head, assets, previousVersion, gh, request)
    expect(gh.mock.calls.filter((call) => call[1].includes('/git/tags/'))).toHaveLength(2)
  })
  it.each([
    ['new target', { finalRef: { ...reference, object: { type: 'commit', sha: 'c'.repeat(40) } } }],
    ['retagged commit', { finalRef: annotated }],
    ['newer Latest', { finalLatest: { ...previous, tag_name: 'v1.3.0' } }],
    ['replaced Latest', { finalLatest: { ...previous, id: 8 } }]
  ])('aborts promotion on %s after verifying the draft', async (_, drift) => {
    const { gh, request } = fixture(draft, false, drift)
    await expect(
      publishRelease(version, head, assets, previousVersion, gh, request)
    ).rejects.toThrow(/tag|Latest/)
    expect(gh.mock.calls.some((call) => call.includes('upload'))).toBe(true)
    expect(gh.mock.calls.some((call) => call.includes('PATCH'))).toBe(false)
    expect(request).not.toHaveBeenCalled()
  })
  it.each([
    ['failed upload', draft, true],
    ['absent asset', { ...draft, assets: draft.assets.slice(1) }],
    [
      'absent blockmap',
      { ...draft, assets: draft.assets.filter((asset) => !asset.name.endsWith('.blockmap')) }
    ],
    ['wrong release', { ...draft, id: 8 }],
    ...[{ state: 'new' }, { digest: null }, { digest: 'wrong' }, { size: 0 }].map((change) => [
      JSON.stringify(change),
      { ...draft, assets: [{ ...draft.assets[0], ...change }, ...draft.assets.slice(1)] }
    ])
  ])('leaves the draft unpublished on %s', async (_, uploaded, failUpload) => {
    const { gh, request } = fixture(uploaded, failUpload)
    await expect(
      publishRelease(version, head, assets, previousVersion, gh, request)
    ).rejects.toThrow()
    expect(gh.mock.calls.some((call) => call.includes('PATCH'))).toBe(false)
    expect(request).not.toHaveBeenCalled()
  })
  it('rejects a failed, truncated or changed anonymous download', async () => {
    for (const [status, length] of [
      [404, 0],
      [200, 0],
      [200, assets[0].size]
    ]) {
      await expect(
        verifyDownloads(
          version,
          assets,
          async () => new Response('bad', { status, headers: { 'Content-Length': String(length) } })
        )
      ).rejects.toThrow()
    }
  })
  it('blocks protocol and version rollback', async () => {
    validateProtocol(5, 5)
    for (const value of [0, 4, 5.5, undefined]) {
      expect(() => validateProtocol(value, 5)).toThrow()
    }
    const latest = async () => Response.json({ version, vendor: { daemonProtocolVersion: 5 } })
    await expect(checkPreviousRelease(version, 5, true, latest)).rejects.toThrow(/advance/)
    await expect(checkPreviousRelease('1.2.4', 4, true, latest)).rejects.toThrow(/decreasing/)
  })
})
