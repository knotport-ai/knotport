const { lstatSync, realpathSync } = require('node:fs')
const { createRequire } = require('node:module')
const { dirname, join, relative } = require('node:path')
const { nativeBuildEntryName } = require('../../native-build/node-addons/native-build-entry.cjs')
const {
  verifyMacNativeAddonFormat,
  verifyNativeBinaryFormat
} = require('../../native-build/native-binary-format.mjs')

function isLocalFile(file, stat) {
  return stat?.isFile() && stat.size > 0 && realpathSync(file) === file
}

function verifyPackagedMacNodePtySpawnHelper(resourcesDir, arch) {
  const resources = realpathSync(resourcesDir)
  const root = join(resources, 'node_modules', 'node-pty')
  const unixTerminal = join(root, 'lib', 'unixTerminal.js')
  const fromDaemon = createRequire(join(resources, 'app.asar.unpacked/out/main/daemon-entry.js'))
  if (
    !isLocalFile(unixTerminal, lstatSync(unixTerminal, { throwIfNoEntry: false })) ||
    fromDaemon.resolve('node-pty/lib/unixTerminal.js') !== unixTerminal
  ) {
    throw new Error('Missing packaged desktop node-pty/lib/unixTerminal.js')
  }

  // The patched loader searches each layout at the package root and then under lib.
  const layouts = [
    join('build', nativeBuildEntryName('node-pty', { platform: 'darwin', arch })),
    'build/Release',
    'build/Debug',
    `prebuilds/darwin-${arch}`
  ]
  const addon = layouts
    .flatMap((layout) => [join(root, layout, 'pty.node'), join(root, 'lib', layout, 'pty.node')])
    .find((file) => {
      const stat = lstatSync(file, { throwIfNoEntry: false })
      if (!stat) {
        return false
      }
      if (!stat.isFile() || realpathSync(file) !== file) {
        throw new Error(`Invalid packaged desktop node-pty/${relative(root, file)}`)
      }
      try {
        verifyMacNativeAddonFormat(file, arch)
        return true
      } catch {
        return false
      }
    })
  if (!addon) {
    throw new Error(`Missing compatible packaged desktop node-pty addon for macOS ${arch}`)
  }

  // Use the first structurally compatible addon in loader order. dlopen and PTY startup need a live check.
  const helper = join(dirname(addon), 'spawn-helper')
  const helperStat = lstatSync(helper, { throwIfNoEntry: false })
  if (!isLocalFile(helper, helperStat) || !(helperStat.mode & 0o111)) {
    throw new Error(`Missing or non-executable packaged desktop node-pty/${relative(root, helper)}`)
  }
  verifyNativeBinaryFormat(helper, 'darwin', arch)
}

module.exports = { verifyPackagedMacNodePtySpawnHelper }
