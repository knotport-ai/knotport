import { constants } from 'node:fs'
import { access, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { expandWindowsEnvironmentVariables } from '../../../shared/shell/launch/windows-environment-expansion'
import { normalizePathEntry } from '../../../shared/shell/command-resolution/node-cli-command-resolution'

export function splitPathEntries(platform: NodeJS.Platform, value: string | null): string[] {
  if (!value) {
    return []
  }
  return value
    .split(platform === 'win32' ? ';' : ':')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

export function uniquePathEntries(platform: NodeJS.Platform, entries: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const entry of entries) {
    const key = platform === 'win32' ? normalizeWindowsPath(entry) : entry
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(entry)
  }
  return result
}

export function samePathEntry(
  platform: NodeJS.Platform,
  left: string,
  right: string,
  windowsEnvironment: NodeJS.ProcessEnv = process.env,
  expandWindowsVariables = true
): boolean {
  return platform === 'win32'
    ? normalizeWindowsPath(left, windowsEnvironment, expandWindowsVariables) ===
        normalizeWindowsPath(right, windowsEnvironment, expandWindowsVariables)
    : left === right
}

export function isPathInsideOrEqual(parentPath: string, childPath: string): boolean {
  const childRelative = relative(parentPath, childPath)
  return childRelative === '' || (!childRelative.startsWith('..') && !isAbsolute(childRelative))
}

export async function isExecutableFile(commandPath: string): Promise<boolean> {
  try {
    const stats = await stat(commandPath)
    if (!stats.isFile()) {
      return false
    }
    await access(commandPath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function normalizeWindowsPath(
  value: string,
  env: NodeJS.ProcessEnv = process.env,
  expandEnvironmentVariables = true
): string {
  const unquoted = normalizePathEntry('win32', value)
  return (expandEnvironmentVariables ? expandWindowsEnvironmentVariables(unquoted, env) : unquoted)
    .replaceAll('/', '\\')
    .replace(/\\+$/, '')
    .toLowerCase()
}

export function escapeWindowsBatchValue(value: string): string {
  // cmd.exe expands %VAR% and %0-%9 inside double quotes during batch parsing.
  return value.replaceAll('%', '%%').replaceAll('"', '""')
}

export function isAbsoluteForPlatform(platform: NodeJS.Platform, value: string): boolean {
  if (platform === 'win32') {
    return /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\')
  }
  return isAbsolute(value)
}

/** Sealed macOS app bundle paths must never be overwritten or removed by CLI registration. */
export async function isInsideMacAppBundle(candidatePath: string): Promise<boolean> {
  const bundle = /(?:^|\/)[^/]+\.app\/Contents(?:\/|$)/iu
  const parent = dirname(resolve(candidatePath))
  if (bundle.test(parent)) {
    return true
  }
  try {
    // The registered command may link into an app. Only the destination directory is protected.
    return bundle.test(await realpath(parent))
  } catch {
    return false
  }
}

/** Per-profile `cli/bin` launchers (dev builds and knotportd) are private to their app, not global PATH slots. */
export function isAppInternalCliBinCommand(candidatePath: string, homePath: string): boolean {
  const normalized = resolve(candidatePath).replaceAll('\\', '/')
  const macAppSupport = resolve(homePath, 'Library', 'Application Support').replaceAll('\\', '/')
  if (!normalized.startsWith(`${macAppSupport}/`)) {
    return false
  }
  const relativeToSupport = normalized.slice(macAppSupport.length + 1)
  return /^[^/]+\/cli\/bin\/[^/]+$/.test(relativeToSupport)
}
