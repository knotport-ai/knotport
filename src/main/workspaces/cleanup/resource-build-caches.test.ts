import { execFile } from 'node:child_process'
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  idleForCacheCleanup,
  listBuildCaches,
  removeBuildCache,
  type CacheOwner
} from './resource-build-caches'
import {
  listOrphanedCacheStages,
  removeOrphanedCacheStage
} from '../../git/worktrees/worktree-cache-staging'

const git = promisify(execFile)
const idle = {
  isMainWorktree: false,
  isActive: false,
  isPinned: false,
  isArchived: false,
  hasAttachedPty: false,
  liveTerminalCount: 0,
  unverifiableTerminalCount: 0,
  agents: [],
  status: 'inactive' as const,
  lastActivityAt: 1,
  lastOutputAt: null
}
it('requires affirmative idle evidence and protects active, recent, pinned and primary workspaces', () => {
  const now = Date.now()
  expect(idleForCacheCleanup(idle, now)).toBe(true)
  for (const change of [
    { isActive: true },
    { isPinned: true },
    { isMainWorktree: true },
    { liveTerminalCount: 1 },
    { unverifiableTerminalCount: undefined },
    { hasAttachedPty: true },
    { lastOutputAt: now },
    { lastActivityAt: 0 },
    { removing: true as const }
  ]) {
    expect(idleForCacheCleanup({ ...idle, ...change }, now)).toBe(false)
  }
})

describe.skipIf(process.platform === 'win32')('resource cleanup on a linked Git checkout', () => {
  let root: string
  let owner: CacheOwner
  let cache: string
  let payload: string

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'resource-cleanup-test-')))
    const repo = join(root, 'project')
    const path = join(root, 'review')
    await git('git', ['init', '-q', repo])
    await git('git', ['-C', repo, 'worktree', 'add', '--orphan', '-b', 'review', path])
    const { stdout } = await git('git', ['-C', path, 'rev-parse', '--absolute-git-dir'])
    await utimes(join(stdout.trim(), 'HEAD'), 1, 1)
    owner = { repo, path, instance: 'original', worktreeId: 'review' }
    cache = join(path, 'target')
    payload = join(cache, 'app.o')
    await mkdir(cache)
    await writeFile(join(path, '.gitignore'), 'target/\n')
    await writeFile(join(cache, 'CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55\n')
    await writeFile(payload, 'artifact')
  })
  afterEach(async () => {
    if (root) {
      await rm(root, { recursive: true, force: true })
    }
  })
  it('checks live activity immediately before deletion and refreshes the remaining set', async () => {
    const [item] = await listBuildCaches([owner])
    expect(item?.bytes).toBeGreaterThan(0)
    const check = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    expect(await removeBuildCache(item, check)).toBe(false)
    expect(await readFile(payload, 'utf8')).toBe('artifact')
    expect(await removeBuildCache(item, check)).toBe(true)
    expect(await listBuildCaches([owner])).toEqual([])
    expect(await readFile(join(owner.path, '.gitignore'), 'utf8')).toBe('target/\n')
  })
  it('restores a cache when a session starts during the final validation', async () => {
    const [item] = await listBuildCaches([owner])
    const check = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect(await removeBuildCache(item, check)).toBe(false)
    expect(await readFile(payload, 'utf8')).toBe('artifact')
  })
  it('rejects path traversal, nested links, hard links and unmarked data', async () => {
    const [item] = await listBuildCaches([owner])
    expect(await removeBuildCache({ ...item, relative: '../target' }, async () => true)).toBe(false)
    const alias = join(cache, 'alias')
    await symlink(root, alias)
    expect(await listBuildCaches([owner])).toEqual([])
    await rm(alias)
    await link(payload, alias)
    expect(await listBuildCaches([owner])).toEqual([])
    await rm(alias)
    await rm(join(cache, 'CACHEDIR.TAG'))
    expect(await listBuildCaches([owner])).toEqual([])
    expect(await readFile(payload, 'utf8')).toBe('artifact')
  })
  it('refuses a cache that gained tracked source after preview', async () => {
    const [item] = await listBuildCaches([owner])
    await git('git', ['-C', owner.path, 'add', '-f', 'target/app.o'])
    expect(await removeBuildCache(item, async () => true)).toBe(false)
    expect(await readFile(payload, 'utf8')).toBe('artifact')
  })
  it('restores a changed tree instead of deleting a late write', async () => {
    const [item] = await listBuildCaches([owner])
    expect(
      await removeBuildCache(item, async () => {
        await writeFile(payload, 'new data')
        return true
      })
    ).toBe(false)
    expect(await readFile(payload, 'utf8')).toBe('new data')
  })
  it('requires an old, private, owned stage and rechecks it at click time', async () => {
    const stage = join(root, 'knotport-worktree-seed-abc123')
    await mkdir(stage, { mode: 0o700 })
    await writeFile(join(stage, 'out'), 'partial')
    expect(await listOrphanedCacheStages(root)).toEqual([])
    await utimes(stage, 1, 1)
    const [item] = await listOrphanedCacheStages(root)
    expect(item.bytes).toBe(7)
    await writeFile(join(stage, 'notes.txt'), 'keep')
    expect(await removeOrphanedCacheStage(item, root)).toBe(false)
    expect(await readFile(join(stage, 'notes.txt'), 'utf8')).toBe('keep')
  })
})
