import {
  suggestWorktreeName,
  type WorktreeNameSource
} from '../../../../../../shared/worktree/naming/worktree-name-suggestion'

// The sidebar presents all repos together. Retired names belong to the selected repo.
export function getSuggestedWorktreeName(
  worktreesByRepo: Record<string, readonly WorktreeNameSource[]>,
  retiredNames: readonly string[] = []
): string {
  return suggestWorktreeName(Object.values(worktreesByRepo).flat(), retiredNames)
}
