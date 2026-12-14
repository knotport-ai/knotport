import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export async function githubCliConfigFingerprint(): Promise<string | undefined> {
  // On Windows the CLI can fall back to a WSL installation with its own config.
  if (process.platform === 'win32') {
    return undefined
  }
  const { GH_CONFIG_DIR, XDG_CONFIG_HOME } = process.env
  const directory = resolve(
    homedir(),
    GH_CONFIG_DIR || (XDG_CONFIG_HOME ? join(XDG_CONFIG_HOME, 'gh') : '.config/gh')
  )
  const path = join(directory, 'hosts.yml')
  try {
    const file = await stat(path, { bigint: true })
    if (file.isFile()) {
      const parent = await stat(directory, { bigint: true })
      // Moving the original directory away and back may leave its file's metadata intact.
      return `${path}\0${file.dev}:${file.ino}:${file.size}:${file.mtimeNs}:${file.ctimeNs}:${parent.dev}:${parent.ino}:${parent.ctimeNs}`
    }
  } catch {
    // If we cannot track gh's config, resolve through the CLI without sharing its result.
  }
  return undefined
}
