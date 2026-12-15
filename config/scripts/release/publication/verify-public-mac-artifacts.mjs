import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { publicMacUpdateConfig } from './public-mac-update-config.cjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finalizePublicRelease, publicRecipe, verifyPublicRelease } from './build-public-mac.mjs'
import { createUpdateManifestReleaseInfo } from './update-manifest-release-info.cjs'
import signPublicMac from './sign-public-mac.mjs'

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
    path: zip,
    sha512,
    files: [{ url: zip, size: bytes.length, sha512 }]
  }
  const write = (data) => writeFileSync(join(dir, 'latest-mac.yml'), JSON.stringify(data))
  write(manifest)
  writeFileSync(join(dir, zip), bytes)
  await assert.rejects(verifyPublicRelease(dir, version), /ENOENT/)
  writeFileSync(dmg, 'synthetic')
  await verifyPublicRelease(dir, version)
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
  await finalizePublicRelease(outDir, version)
  const manifest = parse(readFileSync(join(outDir, 'latest-mac.yml'), 'utf8'))
  assert.equal(manifest.minimumSystemVersion, '22.6.0')
  assert.equal(manifest.files.length, 1)
})
