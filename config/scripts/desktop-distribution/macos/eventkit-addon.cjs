const { execFileSync } = require('node:child_process')
const { realpathSync, existsSync } = require('node:fs')
const { join, dirname } = require('node:path')

// Node-API is ABI stable. Build directly into the bundle before signing, never on an end user's Mac.
function buildEventKitAddon(resources, arch) {
  const includes = join(dirname(realpathSync(process.execPath)), '../include/node')
  if (!existsSync(join(includes, 'node_api.h'))) {
    throw new Error('Install Node.js with its Node-API headers to build EventKit.')
  }
  const architectures = arch === 3 ? ['arm64'] : arch === 1 ? ['x86_64'] : ['arm64', 'x86_64']
  execFileSync(
    '/usr/bin/xcrun',
    [
      'clang',
      '-bundle',
      '-undefined',
      'dynamic_lookup',
      '-fobjc-arc',
      '-fblocks',
      '-mmacosx-version-min=14.0',
      ...architectures.flatMap((value) => ['-arch', value]),
      '-Wall',
      '-Werror',
      '-framework',
      'AppKit',
      '-framework',
      'EventKit',
      '-I',
      includes,
      join(__dirname, '../../../../native/eventkit-macos/eventkit.m'),
      '-o',
      join(resources, 'knotport_eventkit.node')
    ],
    { stdio: 'inherit' }
  )
}
module.exports = { buildEventKitAddon }
