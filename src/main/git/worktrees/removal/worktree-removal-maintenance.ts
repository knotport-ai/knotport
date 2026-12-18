import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { cleanOrphanedCacheStages } from '../worktree-cache-staging'

const inFlight = new Map<string, Promise<void>>()

// A successful removal already disposed its own registration. Give unrelated offline
// checkouts a grace period and leave locked worktrees to Git's normal protection.
export async function maintainRemovedWorktree(
  repoPath: string,
  signal?: AbortSignal
): Promise<void> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    return
  }
  const pending = inFlight.get(repoPath)
  if (pending) {
    return pending
  }
  const cleanup = Promise.allSettled([
    gitExecFileAsync(['worktree', 'prune', '--expire=3.months.ago'], {
      cwd: repoPath,
      timeout: 3000,
      spawnOnWorkerThread: true,
      signal
    }),
    cleanOrphanedCacheStages()
  ]).then(() => {
    inFlight.delete(repoPath)
  })
  inFlight.set(repoPath, cleanup)
  return cleanup
}
