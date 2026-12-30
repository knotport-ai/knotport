import { existsSync, readFileSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'
import { discoverUnitFiles, UNIT_INCLUDE } from './dependency-graph/ci-unit-files.mjs'

// A test that asks whether its host is macOS either runs only there or checks more there.
const NAMES_MACOS_HOST =
  /\bprocess\.platform\s*[!=]==\s*['"]darwin['"]|\[[^\]]*['"]darwin['"][^\]]*\]\.includes\(\s*process\.platform\s*\)/

// Tests that need macOS without asking for it.
export const UNDECLARED_MACOS_FILES = [
  // Launch the real Electron app, so they check it on the platform the desktop app ships on.
  'src/main/browser/element-grab/grab-capture-clean.electron.test.ts',
  'src/main/browser/element-grab/grab-offscreen-page.electron.test.ts',
  'src/main/browser/element-grab/grab-page-keys.electron.test.ts',
  // Check less on a file system that tells upper from lower case.
  'src/main/claude-accounts/profiles/claude-profile-paths.test.ts',
  'src/main/plugins/artifacts/plugin-content-safety.test.ts',
  'src/main/workspace-hooks/issue-command-file.test.ts',
  // Skip a check when /bin/zsh or /bin/tcsh is missing, and the Linux runner has neither.
  'src/main/managed-server/install/knotportd-remote-shell-commands.integration.test.ts',
  'src/main/ssh/remote-exec/ssh-posix-command-wrapper.test.ts'
]

/** Every unit test file CI runs, in exactly one of the two hosts it runs on. */
export function partitionUnitFiles(root = process.cwd(), listed = UNDECLARED_MACOS_FILES) {
  const missing = listed.filter((file) => !existsSync(join(root, file)))
  if (missing.length > 0) {
    throw new Error(`UNDECLARED_MACOS_FILES lists missing files: ${missing.join(', ')}`)
  }
  const undeclared = new Set(listed)
  const macos = []
  const crossPlatform = []
  for (const file of discoverUnitFiles(root)) {
    const needsMacos =
      undeclared.has(file) || NAMES_MACOS_HOST.test(readFileSync(join(root, file), 'utf8'))
    ;(needsMacos ? macos : crossPlatform).push(file)
  }
  return { macos, crossPlatform }
}

/** What Vitest collects for KNOTPORT_UNIT_PLATFORM; unset collects every unit test. */
export function unitPlatformSelection(platform, root = process.cwd()) {
  if (!platform) {
    return { include: UNIT_INCLUDE, exclude: [] }
  }
  if (platform === 'macos') {
    return { include: partitionUnitFiles(root).macos, exclude: [] }
  }
  if (platform === 'cross-platform') {
    return { include: UNIT_INCLUDE, exclude: partitionUnitFiles(root).macos }
  }
  throw new Error(`KNOTPORT_UNIT_PLATFORM must be macos or cross-platform, not ${platform}`)
}

/** Narrows a project's own globs to the selected files; the full suite keeps the globs. */
export function narrowToSelection(globs, selected) {
  return selected === UNIT_INCLUDE
    ? globs
    : selected.filter((file) => globs.some((glob) => matchesGlob(file, glob)))
}
