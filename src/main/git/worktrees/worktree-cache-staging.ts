import { lstat, mkdtemp, readdir, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PREFIX = 'knotport-worktree-seed-'
const MAX_AGE_MS = 24 * 60 * 60 * 1000

export function createCacheStage(): Promise<string> {
  return mkdtemp(join(tmpdir(), PREFIX))
}

// Only touch private staging trees. A missing checkout may already have a new owner.
export async function cleanOrphanedCacheStages(root = tmpdir()): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      !entry.name.startsWith(PREFIX) ||
      !/^[a-zA-Z0-9]{6}$/.test(entry.name.slice(PREFIX.length))
    ) {
      continue
    }
    const stage = join(root, entry.name)
    const info = await lstat(stage).catch(() => undefined)
    if (
      !info?.isDirectory() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o077) !== 0 ||
      Date.now() - info.mtimeMs < MAX_AGE_MS
    ) {
      continue
    }
    const contents = await readdir(stage, { withFileTypes: true }).catch(() => [])
    if (
      contents.some(
        (item) =>
          (!item.isDirectory() && !item.isFile()) || !['.tmp', '.cache', 'out'].includes(item.name)
      )
    ) {
      continue
    }
    for (const item of contents) {
      await rm(join(stage, item.name), { recursive: true, force: true }).catch(() => undefined)
    }
    await rmdir(stage).catch(() => undefined)
  }
}
