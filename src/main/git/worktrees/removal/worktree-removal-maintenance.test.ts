import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { cleanOrphanedCacheStages } from '../worktree-cache-staging'
import { maintainRemovedWorktree } from './worktree-removal-maintenance'

vi.mock('../../command-runner/git-exec-file', () => ({ gitExecFileAsync: vi.fn() }))

it.skipIf(process.platform === 'win32')(
  'cleans only private stale stages with regenerable contents',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'stage-test-'))
    try {
      const stage = async (id: string) => {
        const path = join(root, `knotport-worktree-seed-${id}`)
        await mkdir(path, { mode: 0o700 })
        return path
      }
      const old = await stage('abc123')
      const fresh = await stage('abc124')
      const unknown = await stage('abc125')
      const linked = await stage('abc126')
      for (const item of ['.tmp', '.cache', 'out']) {
        await mkdir(join(old, item))
      }
      await writeFile(join(unknown, 'notes'), 'keep')
      await symlink(fresh, join(linked, '.cache'))
      for (const path of [old, unknown, linked]) {
        await utimes(path, 1, 1)
      }
      await cleanOrphanedCacheStages(root)
      expect((await readdir(root)).sort()).toEqual([
        'knotport-worktree-seed-abc124',
        'knotport-worktree-seed-abc125',
        'knotport-worktree-seed-abc126'
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)

it.runIf(['darwin', 'linux'].includes(process.platform))(
  'coalesces maintenance and tolerates failed Git cleanup',
  async () => {
    vi.mocked(gitExecFileAsync).mockRejectedValue(new Error('unavailable'))
    const root = await mkdtemp(join(tmpdir(), 'prune-test-'))
    try {
      vi.stubEnv('TMPDIR', root)
      expect(tmpdir()).toBe(root)
      await Promise.all([maintainRemovedWorktree(root), maintainRemovedWorktree(root)])
      expect(gitExecFileAsync).toHaveBeenCalledExactlyOnceWith(
        ['worktree', 'prune', '--expire=3.months.ago'],
        expect.objectContaining({ cwd: root })
      )
    } finally {
      vi.unstubAllEnvs()
      await rm(root, { recursive: true, force: true })
    }
  }
)
