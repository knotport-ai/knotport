import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { knotportdTemplateMacEntitlements } = require('./packaged-knotportd-template.cjs')

const ENTITLEMENTS = '/repo/resources/build/entitlements.mac.plist'
const TEMPLATE_DIR = join('/app/Contents/Resources', 'knotportd-template')

describe('knotportdTemplateMacEntitlements', () => {
  it('gives the knotportd server binary the app entitlements', () => {
    const knotportd = join(TEMPLATE_DIR, 'targets', 'darwin-arm64', 'knotportd')
    expect(knotportdTemplateMacEntitlements(knotportd, ENTITLEMENTS)).toBe(ENTITLEMENTS)
  })

  it('signs other template binaries with default entitlements', () => {
    for (const path of [
      join('/app/Contents/Resources', 'ripgrep', 'darwin-arm64', 'rg'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'knotportd-browser'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'knotportd.node'),
      join(TEMPLATE_DIR, 'knotportd', 'addon.node')
    ]) {
      expect(knotportdTemplateMacEntitlements(path, ENTITLEMENTS)).toBeUndefined()
    }
  })
})
