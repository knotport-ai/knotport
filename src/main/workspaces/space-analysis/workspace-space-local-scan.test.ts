import { mkdir, mkdtemp, rm, statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'
import { mergeWorktree } from '../../ipc/worktrees/metadata/worktree-metadata-merge'
import { scanLocalWorkspaceSpaceWorktree } from './workspace-space-local-scan'

it.skipIf(process.platform === 'win32')(
  'keeps nominal cache size separate from physical volume headroom',
  async () => {
    const path = await mkdtemp(join(tmpdir(), 'space-scan-'))
    try {
      const repo: Repo = {
        id: 'repo',
        path,
        displayName: 'Project',
        badgeColor: '#000',
        addedAt: 1,
        kind: 'git'
      }
      const worktree = mergeWorktree(
        repo.id,
        { path, branch: 'review', head: '', isMainWorktree: false, isBare: false },
        undefined
      )
      await mkdir(join(path, 'out'))
      await mkdir(join(path, 'docs'))
      const du = `128\t${join(path, 'out')}\n128\t${join(path, 'docs')}\n256\t${path}`
      const now = Date.now()
      const scan = (lastActivityAt: number, isMainWorktree = false) =>
        scanLocalWorkspaceSpaceWorktree(
          repo,
          { ...worktree, lastActivityAt, isMainWorktree },
          now,
          du
        )
      const row = await scan(1)
      expect(row.staleCacheBytes).toBe(128 * 1024)
      expect(row.sizeBytes).toBe(256 * 1024)
      const actual = await statfs(path)
      expect(row.volume?.totalBytes).toBe(actual.blocks * actual.bsize)
      expect(row.volume?.availableBytes).toBeGreaterThan(0)
      expect((await scan(now)).staleCacheBytes).toBeUndefined()
      expect((await scan(1, true)).staleCacheBytes).toBeUndefined()
      expect((await scan(0)).staleCacheBytes).toBeUndefined()
    } finally {
      await rm(path, { recursive: true, force: true })
    }
  }
)
