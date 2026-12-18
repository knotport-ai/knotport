import { checkIgnoredPaths } from '../../source-control/ignores/check-ignored-paths'
import type { Repo } from '../../../../shared/repository/repo-types'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { cloneWorktreeCache } from './worktree-cache-clone'

export async function seedWorktreeCaches(
  repo: Repo,
  worktree: string,
  signal?: AbortSignal
): Promise<void> {
  if (
    repo.agentWorkspaceTrust !== 'pre-trust' ||
    repo.connectionId ||
    (process.platform !== 'darwin' && process.platform !== 'linux')
  ) {
    return
  }
  // Only the user's local Git config may opt in. Never take paths from a branch or hook.
  const deadline = AbortSignal.timeout(15_000)
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline
  const options = { cwd: repo.path, signal: stop, timeout: 1500, spawnOnWorkerThread: true }
  try {
    const { stdout } = await gitExecFileAsync(
      ['config', '--local', '--no-includes', '--null', '--get-all', 'knotport.worktreeCachePath'],
      options
    )
    const paths = [...new Set(stdout.split('\0').filter(Boolean).slice(0, 8))]
    const ignored = new Set(
      await checkIgnoredPaths(
        worktree,
        paths.map((path) => `${path}/`),
        { signal: stop }
      )
    )
    for (const path of paths) {
      if (stop.aborted) {
        break
      }
      if (ignored.has(`${path}/`)) {
        await cloneWorktreeCache(repo.path, worktree, path, stop)
      }
    }
  } catch {
    // No configured paths, unsupported Git, or interrupted creation.
  }
}
