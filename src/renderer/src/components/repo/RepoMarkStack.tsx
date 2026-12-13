import React from 'react'
import { cn } from '@/lib/class-names'
import { RepoMark, type RepoMarkRepo } from './RepoMark'

const DEFAULT_MAX_VISIBLE = 3

/** Compact overlapping stack of synced colored RepoMark badges (e.g. "All projects"). */
export function RepoMarkStack({
  repos,
  max = DEFAULT_MAX_VISIBLE,
  className
}: {
  repos: readonly RepoMarkRepo[]
  max?: number
  className?: string
}): React.JSX.Element | null {
  const visibleRepos = repos.slice(0, Math.max(0, max))
  if (visibleRepos.length === 0) {
    return null
  }
  return (
    <span data-repo-mark-stack="" className={cn('inline-flex shrink-0 items-center', className)}>
      {visibleRepos.map((repo, index) => (
        <span
          key={repo.id}
          title={repo.displayName}
          data-repo-mark-id={repo.id}
          // Why a wrapper: RepoMark sets inline boxShadow for its tile border, which would override ring-*.
          className={cn(
            'inline-flex shrink-0 rounded-[4px] bg-background ring-[1.5px] ring-background',
            index > 0 && '-ml-1'
          )}
        >
          <RepoMark repo={repo} size="sm" />
        </span>
      ))}
    </span>
  )
}
