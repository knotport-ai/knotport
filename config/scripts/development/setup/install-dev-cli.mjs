#!/usr/bin/env node
// Symlink knotport-dev into /usr/local/bin after build:cli for global dev access.
import { existsSync, lstatSync, readlinkSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const scriptDir = import.meta.dirname
const source = path.join(scriptDir, '../launch/knotport-dev.mjs')

const commandPath =
  process.platform === 'darwin' || process.platform === 'linux'
    ? '/usr/local/bin/knotport-dev'
    : null

// Opt-in: a build must not write outside the checkout unless asked to.
if (process.env.KNOTPORT_INSTALL_DEV_CLI !== '1') {
  console.log(
    '[knotport-dev] Skipping global symlink (set KNOTPORT_INSTALL_DEV_CLI=1 to create it).'
  )
  process.exit(0)
}

if (!commandPath) {
  console.log('[knotport-dev] Skipping global symlink (unsupported platform).')
  process.exit(0)
}

function isDanglingSymlink(target) {
  try {
    return lstatSync(target).isSymbolicLink() && !existsSync(target)
  } catch {
    return false
  }
}

function isOwnedByUs(target) {
  try {
    if (!lstatSync(target).isSymbolicLink()) {
      return false
    }
    return readlinkSync(target) === source
  } catch {
    return false
  }
}

// existsSync follows the link, so a link to a removed checkout reads as absent and `ln` then fails.
if (isDanglingSymlink(commandPath)) {
  console.error(
    `[knotport-dev] ${commandPath} points to ${readlinkSync(commandPath)}, which no longer exists, so knotport-dev runs nothing. Point it at this checkout with:\n` +
      `  sudo ln -sf ${source} ${commandPath}`
  )
  process.exit(0)
}

if (existsSync(commandPath)) {
  if (isOwnedByUs(commandPath)) {
    console.log(`[knotport-dev] ${commandPath} already points to dev CLI.`)
    process.exit(0)
  }
  console.error(
    `[knotport-dev] ${commandPath} exists but is not our symlink. Remove it manually if you want the dev CLI installed globally.`
  )
  process.exit(0)
}

try {
  execFileSync('ln', ['-s', source, commandPath], { stdio: 'inherit' })
  console.log(`[knotport-dev] Symlinked ${commandPath} → ${source}`)
} catch {
  console.log(
    `[knotport-dev] Could not create ${commandPath} (permission denied). Run once with:\n` +
      `  sudo ln -s ${source} ${commandPath}`
  )
}
