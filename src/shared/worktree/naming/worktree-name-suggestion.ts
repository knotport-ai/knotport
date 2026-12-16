import { formatGeneratedWorktreeName, worktreeDateKey } from './generated-worktree-name'

export type WorktreeNameSource = {
  path?: string
  name?: string
  slug?: string
  displayName?: string
  branch?: string | null
}

export function suggestionPathBasename(path: string): string {
  const normalized = path.replace(/[\\/]+$/, '')
  const index = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return normalized.slice(index + 1)
}

/** Live rows can have different labels, folders and prefixed Git refs. Retired paths may still own chat history. */
export function suggestWorktreeName(
  existing: Iterable<WorktreeNameSource | string>,
  retiredNames: readonly string[] = [],
  date = new Date()
): string {
  const used = new Set<string>()
  function reserve(value: string | null | undefined): void {
    if (value) {
      used.add(suggestionPathBasename(value.trim()).trim().toLowerCase())
    }
  }
  for (const row of existing) {
    if (typeof row === 'string') {
      reserve(row)
    } else {
      reserve(row.path)
      reserve(row.name)
      reserve(row.slug)
      reserve(row.displayName)
      reserve(row.branch)
    }
  }
  for (const name of retiredNames) {
    reserve(name)
  }
  const dateKey = worktreeDateKey(date)
  let sequence = 1
  while (used.has(formatGeneratedWorktreeName(dateKey, sequence))) {
    sequence += 1
  }
  return formatGeneratedWorktreeName(dateKey, sequence)
}
