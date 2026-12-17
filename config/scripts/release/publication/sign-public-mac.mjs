import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import {
  checkHelpers,
  plistValue,
  publicBundleId,
  requirements,
  resolveIdentity
} from './mac-signing-policy.mjs'
import signMacApp from '../../desktop-distribution/macos/sign-mac-app.mjs'
import folderAccess from '../../desktop-distribution/macos/macos-folder-usage-descriptions.cjs'
import host from '../../macos/terminal-host-bundle/macos-terminal-host-bundle.cjs'

// The nested terminal host must match the app's signing identity. Only replace the top-level
// app's terminal host, never build another one while signing nested apps.
export default async function signPublicMac(options) {
  if (!options.identity || options.identity === '-') {
    throw new Error('A Developer ID signing identity is required')
  }
  const identity = resolveIdentity(process.env.CSC_NAME ?? options.identity, options.keychain)
  const bundle = plistValue(options.app, 'CFBundleIdentifier')
  if (options.app.endsWith('/Knotport.app')) {
    assert.equal(bundle, publicBundleId)
    checkHelpers(options.app, bundle)
    const root = resolve(import.meta.dirname, '../../../..')
    await host.buildMacTerminalHost({
      appPath: options.app,
      arch: 'arm64',
      iconPath: join(root, 'out/unsigned-package-inputs/app/resources/build/icon.icns'),
      entitlementsPath: join(root, 'resources/build/entitlements.mac.plist'),
      usageDescriptions: folderAccess.MACOS_FOLDER_USAGE_DESCRIPTIONS,
      signCode(file, { entitlements }) {
        execFileSync('/usr/bin/codesign', [
          '--force',
          '--options',
          'runtime',
          '--timestamp',
          '--sign',
          identity.hash,
          ...(options.keychain ? ['--keychain', options.keychain] : []),
          ...(entitlements ? ['--entitlements', entitlements] : []),
          file
        ])
        execFileSync('/usr/bin/codesign', ['--verify', '--strict', file])
      }
    })
  }
  await signMacApp({
    ...options,
    identity: identity.hash,
    designatedRequirement: requirements(bundle, identity.team).current
  })
}
