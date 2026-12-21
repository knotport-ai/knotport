const { execFileSync } = require('node:child_process')
const { realpathSync, existsSync } = require('node:fs')
const { join, dirname } = require('node:path')

// Node-API is ABI stable. Build directly into the bundle before signing, never on an end user's Mac.
function buildAddon(resources, arch, framework, source, filename) {
  const includes = join(dirname(realpathSync(process.execPath)), '../include/node')
  if (!existsSync(join(includes, 'node_api.h'))) {
    throw new Error('Install Node.js with its Node-API headers to build macOS connectors.')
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
      framework,
      '-I',
      includes,
      join(__dirname, '../../../../native', source),
      '-o',
      join(resources, filename)
    ],
    { stdio: 'inherit' }
  )
}
function buildEventKitAddon(resources, arch) {
  buildAddon(resources, arch, 'EventKit', 'eventkit-macos/eventkit.m', 'knotport_eventkit.node')
}
function buildLocalReadAddon(resources, arch) {
  buildAddon(
    resources,
    arch,
    'Contacts',
    'local-read-macos/local-read.m',
    'knotport_local_read.node'
  )
}
module.exports = { buildEventKitAddon, buildLocalReadAddon }
