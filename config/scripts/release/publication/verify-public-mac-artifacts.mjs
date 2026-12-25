import { createRequire } from 'node:module'
import { parse } from 'yaml'
import { publicMacUpdateConfig } from './public-mac-update-config.cjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finalizePublicRelease, publicRecipe, verifyPublicRelease } from './build-public-mac.mjs'
import { createUpdateManifestReleaseInfo } from './update-manifest-release-info.cjs'
import signPublicMac from './sign-public-mac.mjs'
import { verifyMountedDmg, verifyPublicMacDmg } from './public-mac-dmg.mjs'
import { installedBlockmapBuilder } from './public-mac-blockmap.mjs'

if (process.argv.length > 2) {
  const [flag, file, ...rest] = process.argv.slice(2)
  if (flag !== '--dmg' || !file || rest.length) {
    throw new Error('Expected --dmg followed by the installer path')
  }
  test('the built installer preserves its Finder layout', () => verifyPublicMacDmg(file))
}

test('the public recipe builds locally and rejects unsupported hosts and unsigned apps', async () => {
  const recipe = publicRecipe('darwin', 'arm64')
  assert.equal(recipe.pack.includes('dir'), false)
  assert.deepEqual(recipe.pack.slice(-2), ['--publish', 'never'])
  assert.throws(() => publicRecipe('darwin', 'x64'))
  assert.throws(() => publicRecipe('linux', 'arm64'))
  await assert.rejects(signPublicMac({ identity: '-' }), /Developer ID/)
})

test('the release gate checks both downloads, the daemon protocol and the actual archive', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'knotport-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const version = '0.1.1'
  const dmg = join(dir, 'Knotport-0.1.1-arm64.dmg')
  const zip = 'Knotport-0.1.1-arm64-mac.zip'
  const bytes = Buffer.from('synthetic')
  const sha512 = createHash('sha512').update(bytes).digest('base64')
  const manifest = {
    version,
    ...createUpdateManifestReleaseInfo(),
    minimumSystemVersion: '22.6.0',
    path: zip,
    sha512,
    files: [{ url: zip, size: bytes.length, sha512 }]
  }
  const write = (data) => writeFileSync(join(dir, 'latest-mac.yml'), JSON.stringify(data))
  write(manifest)
  writeFileSync(join(dir, zip), bytes)
  await assert.rejects(verifyPublicRelease(dir, version), /ENOENT/)
  writeFileSync(dmg, 'synthetic')
  await assert.rejects(verifyPublicRelease(dir, version, t.mock.fn()), /ENOENT.*blockmap/)
  const blockmap = join(dir, `${zip}.blockmap`)
  writeFileSync(blockmap, 'not a blockmap')
  await assert.rejects(verifyPublicRelease(dir, version, t.mock.fn()), /gzip JSON blockmap/)
  await installedBlockmapBuilder()(join(dir, zip), 'gzip', blockmap)
  const verifyInstaller = t.mock.fn()
  for (const floor of [undefined, '13.5.0', '22.6', '99.0.0', null]) {
    await t.test(
      `rejects minimumSystemVersion ${String(floor)} before installer inspection`,
      async () => {
        write({ ...manifest, minimumSystemVersion: floor })
        await assert.rejects(
          verifyPublicRelease(dir, version, verifyInstaller),
          /minimumSystemVersion 22\.6\.0/
        )
        assert.equal(verifyInstaller.mock.callCount(), 0)
      }
    )
  }
  write(manifest)
  await verifyPublicRelease(dir, version, verifyInstaller)
  assert.deepEqual(
    verifyInstaller.mock.calls.map((call) => call.arguments),
    [[dmg]]
  )
  await assert.rejects(
    verifyPublicRelease(dir, version, () => {
      throw new Error('Invalid disk image layout')
    }),
    /Invalid disk image layout/
  )
  for (const change of [
    { version: '0.1.0' },
    { vendor: {} },
    { files: [] },
    { path: 'unrelated.zip' },
    { files: [...manifest.files, ...manifest.files] }
  ]) {
    write({ ...manifest, ...change })
    await assert.rejects(verifyPublicRelease(dir, version), /manifest/)
  }
  write(manifest)
  writeFileSync(join(dir, zip), 'tampered!')
  await assert.rejects(verifyPublicRelease(dir, version), /digest/)
  // A blockmap left from another build of the same size cannot pass for this archive.
  writeFileSync(join(dir, zip), bytes)
  const other = join(dir, 'other.zip')
  writeFileSync(other, 'Synthetic')
  await installedBlockmapBuilder()(other, 'gzip', blockmap)
  await assert.rejects(
    verifyPublicRelease(dir, version, t.mock.fn()),
    /blockmap does not match the update archive/
  )
})

test('the installed builder accepts the release config and writes a matching ZIP feed', async (t) => {
  const require = createRequire(import.meta.url)
  const builder = createRequire(require.resolve('electron-builder/package.json'))
  const lib = createRequire(builder.resolve('app-builder-lib/package.json'))
  const { Platform } = lib('./out/core')
  const { Arch } = lib('builder-util')
  const { validateConfiguration } = lib('./out/util/config/config')
  const { createUpdateInfoTasks, writeUpdateInfoFiles } = lib('./out/publish/updateInfoBuilder')
  const config = publicMacUpdateConfig()
  await validateConfiguration(config, { enabled: false, add() {} })
  const outDir = mkdtempSync(join(tmpdir(), 'knotport-builder-'))
  t.after(() => rmSync(outDir, { recursive: true, force: true }))
  const version = '0.1.1'
  const file = join(outDir, 'Knotport-0.1.1-arm64-mac.zip')
  writeFileSync(file, 'synthetic archive')
  writeFileSync(join(outDir, 'Knotport-0.1.1-arm64.dmg'), 'synthetic disk image')
  // The mac ZIP target writes this file next to the archive while packaging.
  await installedBlockmapBuilder()(file, 'gzip', `${file}.blockmap`)
  const packager = {
    platform: Platform.MAC,
    appInfo: { version },
    platformSpecificBuildOptions: config.mac,
    config,
    info: { metadata: {} },
    getResource: async () => null,
    emitArtifactCreated: async () => {}
  }
  const tasks = await createUpdateInfoTasks(
    { packager, file, arch: Arch.arm64, target: { outDir } },
    [config.publish]
  )
  await writeUpdateInfoFiles(tasks, packager)
  const verifyInstaller = t.mock.fn()
  await finalizePublicRelease(outDir, version, verifyInstaller)
  assert.deepEqual(
    verifyInstaller.mock.calls.map((call) => call.arguments),
    [[join(outDir, 'Knotport-0.1.1-arm64.dmg')]]
  )
  const manifest = parse(readFileSync(join(outDir, 'latest-mac.yml'), 'utf8'))
  assert.equal(manifest.minimumSystemVersion, '22.6.0')
  assert.equal(manifest.files.length, 1)
  // electron-updater reads the external blockmap by URL; only embedded blockmaps carry a size.
  assert.equal(manifest.files[0].blockMapSize, undefined)
})

test('a mounted installer needs both Finder files, a Retina image and exact placement', async (t) => {
  const volume = mkdtempSync(join(tmpdir(), 'knotport-layout-'))
  t.after(() => rmSync(volume, { recursive: true, force: true }))
  mkdirSync(join(volume, 'Knotport.app'))
  symlinkSync('/Applications', join(volume, 'Applications'))
  const layout = {
    images: [
      [660, 400, 72, 72],
      [1320, 800, 144, 144]
    ],
    icvl: 'icnv',
    icvp: {
      backgroundType: 2,
      arrangeBy: 'none',
      labelOnBottom: true,
      iconSize: 128,
      textSize: 13
    },
    Iloc: { 'Knotport.app': [170, 190], Applications: [490, 190] },
    bwsp: {
      WindowBounds: '{{400, 520}, {660, 400}}',
      ShowToolbar: false,
      ShowSidebar: false,
      ContainerShowSidebar: false,
      ShowStatusBar: false,
      ShowPathbar: false,
      ShowTabView: false
    }
  }
  const check = (changes = {}) => verifyMountedDmg(volume, () => ({ ...layout, ...changes }))
  await assert.rejects(check(), /\.DS_Store/)
  writeFileSync(join(volume, '.DS_Store'), 'fixture')
  await assert.rejects(check(), /\.background\.tiff/)
  writeFileSync(join(volume, '.background.tiff'), 'fixture')
  await check()
  for (const change of [
    { images: [layout.images[0]] },
    { images: [layout.images[0], [1320, 800, 72, 72]] },
    { Iloc: { Applications: [490, 190] } },
    { Iloc: { 'Knotport.app': [490, 190], Applications: [170, 190] } },
    { icvl: 'Nlsv' },
    { icvp: { ...layout.icvp, arrangeBy: 'name' } },
    { bwsp: { ...layout.bwsp, ShowToolbar: true } }
  ]) {
    await assert.rejects(check(change), assert.AssertionError)
  }
})
