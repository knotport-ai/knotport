import { lstat, mkdtemp, readdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  disposeVerifiedTree,
  inspectDisposableTree,
  type DisposableTree
} from '../../workspaces/cleanup/resource-cleanup-tree'

const PREFIX = 'knotport-worktree-seed-'
const MAX_AGE_MS = 24 * 60 * 60 * 1000

export function createCacheStage(): Promise<string> {
  return mkdtemp(join(tmpdir(), PREFIX))
}

function isStageName(name: string): boolean {
  return name.startsWith(PREFIX) && /^[a-zA-Z0-9]{6}$/.test(name.slice(PREFIX.length))
}

async function isOrphan(stage: string): Promise<boolean> {
  const info = await lstat(stage)
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0 ||
    Date.now() - info.mtimeMs < MAX_AGE_MS ||
    (await realpath(stage)) !== stage
  ) {
    return false
  }
  const contents = await readdir(stage, { withFileTypes: true })
  return contents.every(
    (item) => (item.isDirectory() || item.isFile()) && ['.tmp', '.cache', 'out'].includes(item.name)
  )
}

// Only touch private staging trees. A missing checkout may already have a new owner.
export async function listOrphanedCacheStages(root = tmpdir()): Promise<DisposableTree[]> {
  const directory = await realpath(root)
  const stages: DisposableTree[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isStageName(entry.name)) {
      continue
    }
    const path = join(directory, entry.name)
    if (await isOrphan(path).catch(() => false)) {
      const tree = await inspectDisposableTree(path).catch(() => null)
      if (tree) {
        stages.push(tree)
      }
    }
  }
  return stages
}

export async function removeOrphanedCacheStage(
  tree: DisposableTree,
  root = tmpdir()
): Promise<boolean> {
  if (!isStageName(basename(tree.path)) || dirname(tree.path) !== (await realpath(root))) {
    return false
  }
  return disposeVerifiedTree(tree, () => isOrphan(tree.path))
}

export async function cleanOrphanedCacheStages(root = tmpdir()): Promise<void> {
  for (const stage of await listOrphanedCacheStages(root)) {
    await removeOrphanedCacheStage(stage, root).catch(() => undefined)
  }
}
