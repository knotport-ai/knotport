import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { PublicUpdateRestart } from '../../../../src/main/updater/lifecycle/public-update-restart.ts'
import {
  checkPublicMacRelease,
  matchesPublicMacUpdate
} from '../../../../src/main/updater/releases/public-mac-release.ts'
import { publicMacUpdateConfig } from './public-mac-update-config.cjs'

// Synthetic release and archive. The fixture never contacts GitHub or runs an installer.
const installed = '0.1.9'
const version = '0.1.10'
const stem = 'https://github.com/knotport-ai/knotport/releases'
const archive = 'fixture archive bytes'
const digest = (bytes) => createHash('sha512').update(bytes).digest('base64')
const zip = `Knotport-${version}-arm64-mac.zip`
const dmg = `Knotport-${version}-arm64.dmg`

function asset(name, releaseVersion = version) {
  return {
    name,
    state: 'uploaded',
    size: archive.length,
    browser_download_url: `${stem}/download/v${releaseVersion}/${name}`
  }
}

function fixture(releaseVersion = version, fields = {}) {
  return {
    tag_name: `v${releaseVersion}`,
    html_url: `${stem}/tag/v${releaseVersion}`,
    draft: false,
    prerelease: false,
    assets: [asset(dmg), asset(zip), asset('latest-mac.yml')],
    ...fields
  }
}

function request(body) {
  return async (url, init) => {
    assert.equal(url, 'https://api.github.com/repos/knotport-ai/knotport/releases/latest')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    return Response.json(body)
  }
}

function check(current, body = fixture()) {
  return checkPublicMacRelease(current, 'darwin', 'arm64', request(body))
}

test('equal, older, and legacy versions receive no downgrade', async () => {
  for (const running of [version, '0.2.0', '1.4.214']) {
    assert.deepEqual(await check(running), { kind: 'current' })
  }
})

test('a higher multi-digit version links to the matching official installer', async () => {
  const { kind, release } = await check(installed)
  assert.equal(kind, 'available')
  assert.equal(release.version, version)
  assert.equal(release.installerUrl, `${stem}/download/v${version}/${dmg}`)
  assert.equal(release.zip.name, zip)
})

test('shows a bounded text summary without trusting download or notes links in the body', async () => {
  const body = [
    '[Download for Mac](https://example.org/download)',
    "### What's new",
    '- **Chat** resumes after a restart.',
    '- Read [the guide](https://example.org/guide).',
    '### Installation',
    'Open the disk image.'
  ].join('\r\n')
  const { release } = await check(installed, fixture(version, { body }))
  assert.equal(release.summary, 'Chat resumes after a restart. Read the guide.')
  assert.equal(release.releaseUrl, `${stem}/tag/v${version}`)
  const long = await check(installed, fixture(version, { body: 'x'.repeat(400) }))
  assert.equal(long.release.summary, `${'x'.repeat(319)}…`)
  for (const empty of [null, '', 123, '![image](https://example.org/image)']) {
    assert.equal(
      (await check(installed, fixture(version, { body: empty }))).release.summary,
      undefined
    )
  }
})

test('stable excludes draft and prerelease responses, including mislabeled RC tags', async () => {
  for (const release of [
    fixture(version, { draft: true }),
    fixture(version, { prerelease: true }),
    fixture('0.2.0-rc.1')
  ]) {
    assert.deepEqual(await check(installed, release), { kind: 'no-stable' })
  }
})

test('wrong platform, architecture, repository, and unpublished installer are excluded', async () => {
  for (const [platform, arch] of [
    ['darwin', 'x64'],
    ['linux', 'arm64'],
    ['win32', 'arm64']
  ]) {
    assert.deepEqual(await checkPublicMacRelease(installed, platform, arch, assert.fail), {
      kind: 'unsupported'
    })
  }
  for (const wrong of [
    asset(`Knotport-${version}-x64.dmg`),
    {
      ...asset(dmg),
      browser_download_url: `https://github.com/other/knotport/releases/download/v${version}/${dmg}`
    },
    { ...asset(dmg), state: 'new' }
  ]) {
    assert.deepEqual(await check(installed, fixture(version, { assets: [wrong] })), {
      kind: 'missing-installer'
    })
  }
  assert.deepEqual(
    await check(installed, fixture(version, { html_url: `https://example.com/tag/v${version}` })),
    { kind: 'unreachable' }
  )
})

test('a matching DMG stays available without both in-app assets', async () => {
  for (const assets of [
    [asset(dmg)],
    [asset(dmg), asset(zip)],
    [asset(dmg), asset('latest-mac.yml')]
  ]) {
    const { kind, release } = await check(installed, fixture(version, { assets }))
    assert.equal(kind, 'available')
    assert.equal(release.zip, null)
    assert.equal(matchesPublicMacUpdate(release, {}), false)
  }
})

test('offline, invalid JSON, HTTP errors, and throttling are distinct from current', async () => {
  const responses = [
    [() => Promise.reject(new Error('network offline')), 'unreachable'],
    [() => new Response('invalid JSON'), 'unreachable'],
    [() => new Response(null, { status: 500 }), 'unreachable'],
    [() => new Response(null, { status: 404 }), 'no-stable'],
    [() => new Response(null, { status: 429 }), 'rate-limit'],
    [
      () => new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0' } }),
      'rate-limit'
    ]
  ]
  for (const [respond, kind] of responses) {
    assert.deepEqual(
      await checkPublicMacRelease(installed, 'darwin', 'arm64', async () => respond()),
      { kind }
    )
  }
})

test('package targets match the public manifest and archive contract', async () => {
  const config = publicMacUpdateConfig()
  const name = (pattern, ext) =>
    pattern
      .replace('${productName}', 'Knotport')
      .replace('${version}', version)
      .replace('${arch}', 'arm64')
      .replace('${ext}', ext)
  assert.deepEqual(config.mac.target, [
    { target: 'dmg', arch: 'arm64' },
    { target: 'zip', arch: 'arm64' }
  ])
  assert.equal(config.publish.provider, 'generic')
  assert.equal(config.publish.channel, 'latest')
  assert.equal(config.publish.url, `${stem}/latest/download`)
  assert.equal(config.dmg.writeUpdateInfo, false)
  assert.equal(name(config.dmg.artifactName, 'dmg'), dmg)
  assert.equal(name(config.mac.artifactName, 'zip'), zip)

  const { release } = await check(installed)
  const file = { url: zip, sha512: digest(archive), size: archive.length }
  const manifest = { version, files: [file], ...config.releaseInfo }
  assert.ok(manifest.vendor.daemonProtocolVersion > 0)
  assert.ok(matchesPublicMacUpdate(release, manifest))
  for (const update of [
    { ...manifest, version: '0.1.11' },
    { ...manifest, files: [{ ...file, url: zip.replace('arm64', 'x64') }] },
    { ...manifest, files: [{ ...file, url: `https://example.com/${zip}` }] },
    { ...manifest, files: [{ ...file, size: file.size + 1 }] },
    { ...manifest, files: [{ ...file, sha512: 'bad hash' }] },
    { ...manifest, files: [file, file] }
  ]) {
    assert.equal(matchesPublicMacUpdate(release, update), false)
  }
})

test('the installer uses a Retina background and places the app left of Applications', () => {
  const { dmg } = publicMacUpdateConfig()
  assert.equal(dmg.title, '${productName} ${version}')
  assert.equal(dmg.icon, null)
  assert.equal(dmg.background, 'resources/dmg/installer.png')
  assert.equal(dmg.iconSize, 128)
  assert.equal(dmg.iconTextSize, 13)
  assert.deepEqual(dmg.contents, [
    { type: 'file', name: 'Knotport.app', x: 170, y: 190 },
    { type: 'link', path: '/Applications', x: 490, y: 190 }
  ])
  for (const scale of [1, 2]) {
    const path = scale === 1 ? dmg.background : dmg.background.replace('.png', '@2x.png')
    const { width, height } = PNG.sync.read(
      readFileSync(new URL(`../../../../${path}`, import.meta.url))
    )
    assert.deepEqual([width, height], [660 * scale, 400 * scale])
  }
})

test('the local release config preserves staged packaging checks and requires normal signing', async () => {
  const require = createRequire(import.meta.url)
  const stagedPath = require.resolve('../../../electron-builder.unsigned.config.cjs')
  const configPath = require.resolve('../../../electron-builder.public-mac.config.cjs')
  const staged = {
    appId: 'ai.knotport.app',
    productName: 'Knotport',
    directories: { app: '/fixture/staged-app' },
    asar: true,
    mac: { icon: '/fixture/Knotport.icns', identity: null },
    afterPack: () => {
      throw new Error('invalid staged input')
    }
  }
  require.cache[stagedPath] = { exports: staged }
  try {
    const config = require(configPath)
    assert.deepEqual(config.dmg, publicMacUpdateConfig().dmg)
    assert.equal(config.appId, staged.appId)
    await assert.rejects(config.afterPack({}), /invalid staged input/)
    assert.equal(typeof config.afterSign, 'function')
    assert.ok(
      config.mac.signIgnore.some((pattern) =>
        new RegExp(pattern).test(
          '/Contents/Helpers/Knotport Agents.app/Contents/MacOS/Knotport Agents'
        )
      )
    )
    assert.deepEqual(config.protocols[0].schemes, ['knotport'])
    assert.equal(config.forceCodeSigning, true)
    assert.equal(config.mac.hardenedRuntime, true)
    assert.equal(config.mac.notarize, true)
    assert.equal(config.mac.identity, undefined)
    assert.match(config.mac.sign, /\/sign-public-mac\.mjs$/)
    assert.equal(config.publish.provider, 'generic')
  } finally {
    delete require.cache[configPath]
    delete require.cache[stagedPath]
  }
})

test('deferred restart coalesces requests, supports cancellation, and resumes when work ends', async () => {
  let busy = true
  let pending = true
  let held = 0
  const ready = []
  const restart = new PublicUpdateRestart(
    () => busy,
    () => pending,
    () => {
      held++
    },
    (target) => ready.push(target),
    1
  )
  try {
    restart.request(version)
    await sleep(10)
    assert.ok(held > 0)
    assert.deepEqual(ready, [])
    restart.cancel()
    busy = false
    await sleep(10)
    assert.deepEqual(ready, [])
    restart.request(version)
    restart.request(version)
    await sleep(10)
    assert.deepEqual(ready, [version])
    assert.deepEqual(await check(ready[0]), { kind: 'current' })
    // The update is no longer ready, so work that ends must not restart the app any more.
    restart.request(version)
    pending = false
    await sleep(10)
    assert.deepEqual(ready, [version])
  } finally {
    restart.cancel()
  }
})
