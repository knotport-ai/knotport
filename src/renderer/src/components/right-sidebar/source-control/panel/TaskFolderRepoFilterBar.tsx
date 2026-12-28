import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import { Layers, RefreshCw } from 'lucide-react'
import type { MultiRepoRepositoryStatus } from '../../../../../../shared/project/source-control/multi-repo-source-control-types'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'

type TaskFolderRepoFilterBarProps = {
  repositories: readonly MultiRepoRepositoryStatus[]
  /** Null until the repositories' status is first read. */
  totalChanges: number | null
  selectedRepoRoot: string
  onSelectRepoRoot: (root: string) => void
  onRefresh: () => void
  /** While a failed read offers its own Try again, Refresh steps aside in its place. */
  refreshAside?: boolean
  rightSlot?: React.ReactNode
}

export function TaskFolderRepoFilterBar({
  repositories,
  totalChanges,
  selectedRepoRoot,
  onSelectRepoRoot,
  onRefresh,
  refreshAside = false,
  rightSlot
}: TaskFolderRepoFilterBarProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center gap-1 border-b border-border/60 px-2.5 py-1.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => onSelectRepoRoot('all')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-2xs transition-colors',
            selectedRepoRoot === 'all'
              ? 'bg-accent font-medium text-foreground'
              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
          )}
        >
          <Layers className="size-3 shrink-0" />
          <WeightStableLabel weight={500}>
            {t('sourceControl.multiRepo.allRepos', 'All repos')}
          </WeightStableLabel>
          {totalChanges === null ? null : (
            <span className="font-mono tabular-nums opacity-75">{totalChanges}</span>
          )}
        </button>
        {repositories.map((repo) => {
          const active = selectedRepoRoot === repo.rootPath
          return (
            <button
              key={repo.rootPath}
              type="button"
              onClick={() => onSelectRepoRoot(repo.rootPath)}
              className={cn(
                'inline-flex max-w-[140px] items-center gap-1 rounded-md px-2 py-1 text-2xs transition-colors',
                active
                  ? 'bg-accent font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
              )}
            >
              <WeightStableLabel weight={500} truncate className="min-w-0">
                {repo.displayName}
              </WeightStableLabel>
              {repo.changes.length > 0 ? (
                <span className="font-mono tabular-nums opacity-75">{repo.changes.length}</span>
              ) : null}
            </button>
          )
        })}
      </div>
      {rightSlot}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        onClick={onRefresh}
        disabled={refreshAside}
        aria-hidden={refreshAside || undefined}
        className={refreshAside ? 'invisible' : undefined}
        aria-label={t('sourceControl.multiRepo.refresh', 'Refresh repositories')}
      >
        <RefreshCw className="size-3" />
      </Button>
    </div>
  )
}
