import { isGeneratedWorktreeName } from '../../../../shared/worktree/naming/generated-worktree-name'

export function normalizeRetirableGeneratedName(name: string): string | null {
  const normalized = name.trim()
  return isGeneratedWorktreeName(normalized) ? normalized : null
}
