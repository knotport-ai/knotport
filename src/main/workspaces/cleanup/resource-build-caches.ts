import { lstat, readFile, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseGitdirMarkerPayload } from '../../../shared/git/metadata/gitdir-marker-payload'
import { findLinkedWorktreeGitDirectory } from '../../../shared/git/worktrees/git-worktree-admin'
import { worktreeIdentityKey } from '../../../shared/worktree/id'
import type { RuntimeWorktreePsSummary } from '../../../shared/worktree/catalog/runtime-worktree-contracts'
import {
  getPersistedWorkspaceCleanupActivityAt,
  isWorkspaceOldForCleanup
} from '../../../shared/workspace-cleanup/workspace-cleanup'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { checkIgnoredPaths } from '../../git/source-control/ignores/check-ignored-paths'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { readWorktreeMetaForRepo } from '../../persistence/host-qualified-worktree-meta'
import {
  dirtyEditorWorktreeIds,
  isOwnedCleanupSummary,
  listWorkspaceCleanupOwnedRepos
} from './workspace-cleanup-host-evidence'
import { readWorkspaceCleanupTerminalActivity } from './workspace-cleanup-terminal-activity'
import {
  disposeVerifiedTree,
  inspectDisposableTree,
  type DisposableTree
} from './resource-cleanup-tree'

const CACHE_PATHS = [
  'native/target',
  'target',
  '.cache',
  'out',
  'node_modules/.cache',
  '.next/cache'
]
const CACHE_SIGNATURE = 'Signature: 8a477f597d28d172789f06886806bc55'

export type CacheOwner = {
  worktreeId: string
  instance: string
  path: string
  repo: string
}

export type BuildCache = DisposableTree & { owner: CacheOwner; relative: string }

export function idleForCacheCleanup(
  row: Pick<
    RuntimeWorktreePsSummary,
    | 'isMainWorktree'
    | 'isActive'
    | 'isPinned'
    | 'removing'
    | 'removalRecorded'
    | 'removalError'
    | 'hasAttachedPty'
    | 'liveTerminalCount'
    | 'unverifiableTerminalCount'
    | 'agents'
    | 'status'
    | 'isArchived'
    | 'createdAt'
    | 'lastActivityAt'
    | 'lastOutputAt'
  >,
  now: number
): boolean {
  const lastActivityAt = Math.max(
    row.lastActivityAt ?? 0,
    row.createdAt ?? 0,
    row.lastOutputAt ?? 0
  )
  return (
    !row.isMainWorktree &&
    !row.isActive &&
    !row.isPinned &&
    !row.removing &&
    !row.removalRecorded &&
    !row.removalError &&
    !row.hasAttachedPty &&
    row.liveTerminalCount === 0 &&
    row.unverifiableTerminalCount === 0 &&
    (row.status === 'inactive' || row.status === 'done') &&
    row.agents.every((agent) => agent.state === 'done') &&
    lastActivityAt > 0 &&
    isWorkspaceOldForCleanup({ ...row, lastActivityAt }, now)
  )
}

async function inactiveOwners(
  runtime: KnotportRuntimeService,
  worktreeId?: string
): Promise<CacheOwner[]> {
  const store = runtime.requireStore()
  const ps = await runtime.getWorktreePs(100_000, true, false, worktreeId)
  if (ps.truncated) {
    throw new Error('Incomplete workspace activity evidence')
  }
  const repos = listWorkspaceCleanupOwnedRepos(store)
  const dirty = dirtyEditorWorktreeIds(store, runtime)
  const owners: CacheOwner[] = []
  for (const row of ps.worktrees) {
    const repo = repos.get(row.repoId)
    if (
      !repo ||
      repo.connectionId ||
      !isOwnedCleanupSummary(row, repos) ||
      dirty.has(worktreeIdentityKey(row.worktreeId)) ||
      !idleForCacheCleanup(row, Date.now()) ||
      !row.worktreeInstanceId ||
      row.bot ||
      row.botHome ||
      row.workspaceLineage
    ) {
      continue
    }
    const meta = readWorktreeMetaForRepo(store, row.worktreeId, repo)
    if (
      !meta?.knotportCreatedAt ||
      meta.instanceId !== row.worktreeInstanceId ||
      meta.isPinned ||
      !isWorkspaceOldForCleanup(
        {
          isArchived: row.isArchived,
          lastActivityAt: getPersistedWorkspaceCleanupActivityAt(meta)
        },
        Date.now()
      )
    ) {
      continue
    }
    owners.push({
      worktreeId: row.worktreeId,
      instance: row.worktreeInstanceId,
      path: row.path,
      repo: repo.path
    })
  }
  return owners
}

async function verifyCheckout(owner: CacheOwner): Promise<boolean> {
  const uid = process.getuid?.()
  const marker = join(owner.path, '.git')
  const root = await lstat(owner.path)
  const file = await lstat(marker)
  if (
    uid === undefined ||
    root.uid !== uid ||
    !root.isDirectory() ||
    !file.isFile() ||
    file.uid !== uid ||
    file.size > 8192 ||
    (await realpath(owner.path)) !== owner.path
  ) {
    return false
  }
  const admin = await findLinkedWorktreeGitDirectory(owner.repo, owner.path)
  const link = parseGitdirMarkerPayload(await readFile(marker, 'utf8'))
  if (!admin || !link || resolve(owner.path, link) !== admin) {
    return false
  }
  const unlocked = await lstat(join(admin, 'locked')).then(
    () => false,
    (error: NodeJS.ErrnoException) => error.code === 'ENOENT'
  )
  return unlocked && Date.now() - (await lstat(join(admin, 'HEAD'))).mtimeMs >= 24 * 60 * 60 * 1000
}

async function isDisposableCache(owner: CacheOwner, relative: string): Promise<boolean> {
  // A path name or ignore rule alone cannot prove that local files can be regenerated.
  if (!CACHE_PATHS.includes(relative)) {
    return false
  }
  const path = join(owner.path, relative)
  const marker = join(path, 'CACHEDIR.TAG')
  if ((await realpath(path)) !== path || (await lstat(dirname(path))).uid !== process.getuid?.()) {
    return false
  }
  const tag = await lstat(marker)
  if (
    !tag.isFile() ||
    tag.uid !== process.getuid?.() ||
    tag.size > 4096 ||
    !(await readFile(marker, 'utf8')).startsWith(CACHE_SIGNATURE)
  ) {
    return false
  }
  if (!(await checkIgnoredPaths(owner.path, [`${relative}/`])).length) {
    return false
  }
  // An ignored directory can still contain tracked files or exceptions to ignore rules.
  const { stdout } = await gitExecFileAsync(
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', relative],
    { cwd: owner.path, spawnOnWorkerThread: true, timeout: 5000, maxBuffer: 4096 }
  )
  return stdout.length === 0
}

export async function listBuildCaches(owners: CacheOwner[]): Promise<BuildCache[]> {
  const caches: BuildCache[] = []
  for (const owner of owners) {
    // Avoid reading the repository's whole registration list for checkouts without a cache.
    const present = await Promise.all(
      CACHE_PATHS.map(async (relative) =>
        (await lstat(join(owner.path, relative, 'CACHEDIR.TAG')).catch(() => null))?.isFile()
          ? relative
          : null
      )
    )
    if (!present.some(Boolean) || !(await verifyCheckout(owner).catch(() => false))) {
      continue
    }
    for (const relative of present) {
      if (!relative) {
        continue
      }
      if (await isDisposableCache(owner, relative).catch(() => false)) {
        const tree = await inspectDisposableTree(join(owner.path, relative)).catch(() => null)
        if (tree?.bytes) {
          caches.push({ ...tree, owner, relative })
        }
      }
    }
  }
  return caches
}

export async function scanBuildCaches(runtime: KnotportRuntimeService): Promise<BuildCache[]> {
  return listBuildCaches(await inactiveOwners(runtime))
}

export async function removeBuildCache(
  cache: BuildCache,
  stillIdle: (owner: CacheOwner) => Promise<boolean>
): Promise<boolean> {
  const { owner, relative } = cache
  if (!CACHE_PATHS.includes(relative) || cache.path !== join(owner.path, relative)) {
    return false
  }
  return disposeVerifiedTree(
    cache,
    async () =>
      (await verifyCheckout(owner)) &&
      (await isDisposableCache(owner, relative)) &&
      (await stillIdle(owner)),
    async () => (await verifyCheckout(owner)) && (await stillIdle(owner))
  )
}

export async function recheckCacheOwner(
  runtime: KnotportRuntimeService,
  owner: CacheOwner
): Promise<boolean> {
  const activity = await readWorkspaceCleanupTerminalActivity(runtime, owner.worktreeId, new Map())
  if (activity !== 'idle') {
    return false
  }
  const rows = await inactiveOwners(runtime, owner.worktreeId)
  return rows.some(
    (row) =>
      row.path === owner.path &&
      row.repo === owner.repo &&
      row.instance === owner.instance &&
      row.worktreeId === owner.worktreeId
  )
}
