import type { Store } from '../../persistence/loading-store/store'
import { worktreeRemovalLifetime } from './worktree-removal-lifetime'

/** Clears worktree folders an earlier run left half-removed; a failure only warns. */
export function sweepLeftoverWorktreeTrash(store: Pick<Store, 'getRepos' | 'getSettings'>): void {
  void import('./worktree-trash')
    .then(async ({ collectWorktreeTrashSweepRoots, sweepStaleWorktreeTrash }) =>
      sweepStaleWorktreeTrash(
        await collectWorktreeTrashSweepRoots(store.getRepos(), store.getSettings(), {
          signal: worktreeRemovalLifetime.signal
        }),
        { signal: worktreeRemovalLifetime.signal }
      )
    )
    .catch((error) => {
      console.warn('[worktrees] Failed to sweep leftover worktree directories:', error)
    })
}
