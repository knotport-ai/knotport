import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdtempSync, readlinkSync, rmdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Reuse the checksum-pinned arm64 toolset from dmg-builder 26.15.3, including its
// Python, ds_store, mac_alias and ImageIO bindings. No system Python packages are needed.
async function readLayout(volume) {
  const require = createRequire(import.meta.url)
  const builder = createRequire(require.resolve('electron-builder/package.json'))
  const { downloadBuilderToolset } = builder('app-builder-lib/out/util/electronGet')
  const filenameWithExt = 'dmgbuild-bundle-arm64-75c8a6c.tar.gz'
  const tools = await downloadBuilderToolset({
    releaseName: 'dmg-builder@1.2.5',
    filenameWithExt,
    checksums: {
      [filenameWithExt]: '793404d0c96687e27d5ee40a668d498c92e36a64d6c2906df511031adb33cbeb'
    }
  })
  const script = join(import.meta.dirname, 'read-dmg-layout.py')
  return JSON.parse(
    execFileSync(join(tools, 'python/bin/python3'), ['-I', '-B', script, volume], {
      encoding: 'utf8'
    })
  )
}

export async function verifyMountedDmg(volume, inspect = readLayout) {
  assert.ok(lstatSync(join(volume, 'Knotport.app')).isDirectory(), 'Missing Knotport.app')
  assert.equal(readlinkSync(join(volume, 'Applications')), '/Applications')
  for (const name of ['.DS_Store', '.background.tiff']) {
    assert.ok(lstatSync(join(volume, name)).isFile(), `Missing ${name}`)
  }
  const { images, icvl, icvp, bwsp, Iloc } = await inspect(volume)
  assert.deepEqual(images, [
    [660, 400, 72, 72],
    [1320, 800, 144, 144]
  ])
  assert.equal(icvl, 'icnv')
  assert.partialDeepStrictEqual(icvp, {
    backgroundType: 2,
    arrangeBy: 'none',
    labelOnBottom: true,
    iconSize: 128,
    textSize: 13
  })
  assert.deepEqual(Iloc, { 'Knotport.app': [170, 190], Applications: [490, 190] })
  assert.match(bwsp.WindowBounds, /\{660, 400\}\}$/)
  for (const key of [
    'ShowToolbar',
    'ShowSidebar',
    'ContainerShowSidebar',
    'ShowStatusBar',
    'ShowPathbar',
    'ShowTabView'
  ]) {
    assert.equal(bwsp[key], false, `Expected bwsp.${key} to be false`)
  }
}

export async function verifyPublicMacDmg(file, inspectApp) {
  const mount = mkdtempSync(join(tmpdir(), 'knotport-installer-'))
  let attached = false
  try {
    execFileSync('/usr/bin/hdiutil', [
      'attach',
      '-nobrowse',
      '-noautoopen',
      '-readonly',
      '-mountpoint',
      mount,
      resolve(file)
    ])
    attached = true
    await verifyMountedDmg(mount)
    await inspectApp?.(join(mount, 'Knotport.app'))
  } finally {
    if (attached) {
      execFileSync('/usr/bin/hdiutil', ['detach', mount])
    }
    rmdirSync(mount)
  }
}
