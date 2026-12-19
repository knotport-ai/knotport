// The bot home as an end state. A turn's home writes are the files it created, changed or removed
// there, apart from the project checkouts (graded thread-wide as in-place edits), the bot's own
// SOUL.md and MEMORY.md, and the agent CLIs' own state folders.
import { lstat, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'

const OWN_FILES = new Set(['SOUL.md', 'MEMORY.md'])
const AGENT_STATE_DIRS = new Set(['.claude', '.codex', '.gemini', '.agents'])

/** Relative path to a size and mtime stamp, for every file the home holds. */
export type HomeSnapshot = Map<string, string>

export async function homeSnapshot(
  home: string,
  skipDirs: readonly string[]
): Promise<HomeSnapshot> {
  const skip = new Set(skipDirs)
  const files: HomeSnapshot = new Map()
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      const rel = relative(home, path)
      if (
        skip.has(path) ||
        OWN_FILES.has(rel) ||
        (dir === home && AGENT_STATE_DIRS.has(entry.name))
      ) {
        continue
      }
      if (entry.isDirectory()) {
        await walk(path)
      } else {
        const stats = await lstat(path)
        files.set(rel, `${stats.size}:${stats.mtimeMs}`)
      }
    }
  }
  await walk(home)
  return files
}

/** Files added, changed or removed between two snapshots, sorted. */
export function homeWrites(before: HomeSnapshot, after: HomeSnapshot): string[] {
  const changed = new Set<string>()
  for (const [path, stamp] of after) {
    if (before.get(path) !== stamp) {
      changed.add(path)
    }
  }
  for (const path of before.keys()) {
    if (!after.has(path)) {
      changed.add(path)
    }
  }
  return [...changed].toSorted()
}
