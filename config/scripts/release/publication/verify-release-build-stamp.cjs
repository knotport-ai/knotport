const { readFileSync, readdirSync } = require('node:fs')
const { join } = require('node:path')

// Written by src/main/startup/profile-startup/release-user-data-guard.ts.
const STAMP = /knotport-build-identity:([a-z]+)/g

/**
 * The environment at packaging time says nothing about how the bundle was compiled. An unstamped
 * bundle in a release treats itself as a local build and leaves the user's data folder behind.
 */
function assertReleaseBuildStamp(mainDirectory, expected) {
  const found = new Set()
  for (const file of readdirSync(mainDirectory, { recursive: true, withFileTypes: true })) {
    if (file.isFile() && file.name.endsWith('.js')) {
      const code = readFileSync(join(file.parentPath, file.name), 'utf8')
      for (const [, identity] of code.matchAll(STAMP)) {
        found.add(identity)
      }
    }
  }
  if (found.size !== 1 || !found.has(expected)) {
    const actual = [...found].sort().join(', ') || 'none'
    throw new Error(
      `The compiled main bundle must be stamped "${expected}", found: ${actual}. Rebuild it with KNOTPORT_BUILD_IDENTITY=${expected} before packaging`
    )
  }
}

module.exports = { assertReleaseBuildStamp }
