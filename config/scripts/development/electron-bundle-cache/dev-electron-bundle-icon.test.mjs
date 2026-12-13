import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { DEV_BUNDLE_ICON_FILE, installDevBundleIcon } from './dev-electron-bundle-icon.mjs'

let root
afterEach(() => {
  if (root) {
    rmSync(root, { recursive: true, force: true })
    root = undefined
  }
})

it('replaces the stock Electron icon and drops the asset catalog override', () => {
  root = mkdtempSync(join(tmpdir(), 'knotport-dev-icon-'))
  const appPath = join(root, 'Knotport.app')
  const resources = join(appPath, 'Contents', 'Resources')
  mkdirSync(resources, { recursive: true })
  writeFileSync(join(resources, DEV_BUNDLE_ICON_FILE), 'electron-atom')
  writeFileSync(join(resources, 'Assets.car'), 'electron-catalog')
  const iconSourcePath = join(root, 'icon.icns')
  writeFileSync(iconSourcePath, 'knotport-icon')
  const removed = []

  installDevBundleIcon({
    appPath,
    iconSourcePath,
    execFile: (_cmd, args) => removed.push(args.slice(0, 2))
  })

  expect(readFileSync(join(resources, DEV_BUNDLE_ICON_FILE), 'utf8')).toBe('knotport-icon')
  expect(existsSync(join(resources, 'Assets.car'))).toBe(false)
  expect(removed).toEqual([['-remove', 'CFBundleIconName']])
})
