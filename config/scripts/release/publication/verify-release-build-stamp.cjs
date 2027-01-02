const { readFileSync, readdirSync } = require('node:fs')
const { join } = require('node:path')

// Written by src/main/startup/profile-startup/release-user-data-guard.ts.
const STAMP = /knotport-build-identity:([a-z]+)/g
// Written by src/main/updater/lifecycle/release-signing-team.ts.
const TEAM_STAMP = /knotport-signing-team:(\w+)/g

/**
 * The environment at packaging time says nothing about how the bundle was compiled. An unstamped
 * bundle in a release treats itself as a local build and leaves the user's data folder behind. One
 * that does not name its signing team never updates itself. `expectedTeam` is 'null' for a release
 * that no Apple team signs.
 */
function assertReleaseBuildStamp(mainDirectory, expected, expectedTeam) {
  assertStamp(mainDirectory, STAMP, expected, `KNOTPORT_BUILD_IDENTITY=${expected}`)
  const team = expectedTeam === 'null' ? 'no APPLE_TEAM_ID' : 'the APPLE_TEAM_ID that signs it'
  assertStamp(mainDirectory, TEAM_STAMP, expectedTeam, team)
}

function assertStamp(mainDirectory, stamp, expected, setting) {
  const found = new Set()
  for (const file of readdirSync(mainDirectory, { recursive: true, withFileTypes: true })) {
    if (file.isFile() && file.name.endsWith('.js')) {
      const code = readFileSync(join(file.parentPath, file.name), 'utf8')
      for (const [, value] of code.matchAll(stamp)) {
        found.add(value)
      }
    }
  }
  if (found.size !== 1 || !found.has(expected)) {
    const actual = [...found].sort().join(', ') || 'none'
    throw new Error(
      `The compiled main bundle must be stamped "${expected}", found: ${actual}. Rebuild it with ${setting} before packaging`
    )
  }
}

module.exports = { assertReleaseBuildStamp }
