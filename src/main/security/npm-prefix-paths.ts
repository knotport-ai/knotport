import { constants } from 'node:fs'
import { access, lstat, open, realpath, stat } from 'node:fs/promises'
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { isPathInsideOrEqual } from '../../shared/file-access/cross-platform-path'

export async function existingPath(path: string, file: boolean): Promise<string | undefined> {
  try {
    const real = await realpath(path)
    const info = await stat(real)
    return (file ? info.isFile() : info.isDirectory()) ? real : undefined
  } catch {
    return undefined
  }
}

export async function programPrefix(
  program: string,
  searchPath: string
): Promise<string | undefined> {
  for (const entry of searchPath.split(delimiter)) {
    if (!isAbsolute(entry) || basename(entry) !== 'bin') {
      continue
    }
    const bin = resolve(entry)
    const executable = join(bin, program)
    try {
      await access(executable, constants.X_OK)
      if ((await stat(executable)).isFile()) {
        return dirname(bin)
      }
    } catch {
      continue
    }
  }
  return undefined
}

export async function npmUserPrefix(config: string, home: string): Promise<string | undefined> {
  try {
    const file = await open(config, constants.O_RDONLY | constants.O_NONBLOCK)
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size > 64 * 1024) {
        return undefined
      }
      const buffer = Buffer.alloc(info.size)
      const { bytesRead } = await file.read(buffer)
      const contents = buffer.toString('utf8', 0, bytesRead)
      const prefix = [
        ...contents.matchAll(/^[ \t]*prefix[ \t]*=[ \t]*(?:"([^"]+)"|'([^']+)'|([^#;\r\n]+))/gmu)
      ].at(-1)
      const value = (prefix?.[1] ?? prefix?.[2] ?? prefix?.[3])?.trim()
      return value?.replace(/^(?:~|\$\{HOME\})(?=\/)/u, () => home)
    } finally {
      await file.close()
    }
  } catch {
    return undefined
  }
}

export function absolute(value: string | undefined): string | undefined {
  const candidate = value?.trim()
  return candidate && isAbsolute(candidate) ? candidate : undefined
}

/** Validate a missing, explicitly configured prefix without creating anything on the host. */
export async function freshHomeNpmPrefix(
  configured: string | undefined,
  homeDir: string,
  home: string,
  isAllowed: (path: string) => boolean
): Promise<string | undefined> {
  if (!configured) {
    return undefined
  }
  const candidate = isPathInsideOrEqual(homeDir, configured)
    ? join(home, relative(homeDir, configured))
    : resolve(configured)
  if (candidate === home || !isPathInsideOrEqual(home, candidate) || !isAllowed(candidate)) {
    return undefined
  }
  for (let path = candidate; path !== home; path = dirname(path)) {
    try {
      const info = await lstat(path)
      return path !== candidate && info.isDirectory() && (await realpath(path)) === path
        ? candidate
        : undefined
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') {
        return undefined
      }
    }
  }
  return candidate
}
