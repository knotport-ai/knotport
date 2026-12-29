const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const staged = require('./electron-builder.unsigned.config.cjs')
const {
  publicMacUpdateConfig
} = require('./scripts/release/publication/public-mac-update-config.cjs')
const {
  assertReleaseBuildStamp
} = require('./scripts/release/publication/verify-release-build-stamp.cjs')

const {
  MACOS_FOLDER_USAGE_DESCRIPTIONS,
  applyMacHelperFolderUsageDescriptions
} = require('./scripts/desktop-distribution/macos/macos-folder-usage-descriptions.cjs')
const {
  MACOS_PRIVACY_USAGE_DESCRIPTIONS,
  verifyMacPrivacyUsageDescriptions
} = require('./scripts/desktop-distribution/macos/macos-privacy-usage-descriptions.cjs')
const {
  buildMacShipItScheduling
} = require('./scripts/desktop-distribution/macos/macos-shipit-scheduling.cjs')
const {
  macTerminalHostSignIgnore,
  verifyMacTerminalHost
} = require('./scripts/macos/terminal-host-bundle/macos-terminal-host-bundle.cjs')
const updater = publicMacUpdateConfig()
const entitlements = 'resources/build/entitlements.mac.plist'

// Uses the release owner's audited staged inputs. Run with --publish never for local packaging.
module.exports = {
  ...staged,
  ...updater,
  directories: { ...staged.directories, output: 'dist/public-mac-release' },
  forceCodeSigning: true,
  mac: {
    ...updater.mac,
    identity: process.env.CSC_NAME,
    helperBundleId: `${staged.appId}.helper`,
    icon: staged.mac.icon,
    entitlements,
    entitlementsInherit: entitlements,
    sign: 'config/scripts/release/publication/sign-public-mac.mjs',
    signIgnore: macTerminalHostSignIgnore,
    extendInfo: {
      ...MACOS_FOLDER_USAGE_DESCRIPTIONS,
      ...staged.mac.extendInfo,
      ...MACOS_PRIVACY_USAGE_DESCRIPTIONS,
      NSAppleEventsUsageDescription: 'Knotport can interact with other apps when you request it.'
    },
    hardenedRuntime: true,
    notarize: true
  },
  protocols: [{ name: 'Knotport', schemes: ['knotport'] }],
  async afterPack(context) {
    staged.afterPack(context)
    const appPath = join(context.appOutDir, 'Knotport.app')
    const resources = join(appPath, 'Contents', 'Resources')
    readFileSync(join(resources, 'node_modules', 'electron-updater', 'package.json'))
    applyMacHelperFolderUsageDescriptions(appPath, 'Knotport')
    buildMacShipItScheduling(resources, 'arm64')
  },
  async afterSign(context) {
    const appPath = join(context.appOutDir, 'Knotport.app')
    verifyMacPrivacyUsageDescriptions(appPath)
    await verifyMacTerminalHost({
      appPath,
      arch: 'arm64',
      usageDescriptions: MACOS_FOLDER_USAGE_DESCRIPTIONS,
      expectedTeamId: process.env.APPLE_TEAM_ID
    })
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', appPath])
    execFileSync('/usr/bin/xcrun', ['stapler', 'validate', appPath])
  },
  async beforePack(context) {
    if (context.electronPlatformName !== 'darwin' || context.arch !== 3) {
      throw new Error('The public Knotport macOS release requires an Apple silicon build')
    }
    const { version } = JSON.parse(
      readFileSync(join(staged.directories.app, 'package.json'), 'utf8')
    )
    if (
      process.env.KNOTPORT_BUILD_IDENTITY !== 'stable' ||
      version !== require('../package.json').version ||
      typeof version !== 'string' ||
      !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
    ) {
      throw new Error('The public Knotport macOS release requires a stable package version')
    }
    assertReleaseBuildStamp(
      join(staged.directories.app, 'out', 'main'),
      'stable',
      process.env.APPLE_TEAM_ID?.trim()
    )
    execFileSync(
      process.execPath,
      [join(__dirname, 'scripts/desktop-distribution/macos/verify-macos-release-env.mjs')],
      { stdio: 'inherit' }
    )
    await staged.beforePack(context)
  }
}
