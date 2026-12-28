import { useRef, useState } from 'react'
import { ChevronDown, ChevronRight, GitPullRequest, LoaderCircle } from 'lucide-react'
import type { MultiRepoRepositoryStatus } from '../../../../../../shared/project/source-control/multi-repo-source-control-types'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { basename, dirname } from '@/lib/path'
import { STATUS_COLORS } from '@/lib/source-control/paths/git-path-decoration'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SmartTruncate } from '@/components/ui/smart-truncate'

type TaskFolderRepoCardProps = {
  worktreeId: string
  repo: MultiRepoRepositoryStatus
  showIncludeToggle: boolean
  included: boolean
  onToggleInclude: () => void
  defaultExpanded: boolean
  isPushing: boolean
  onPushAndPr: () => void
}

function diffLineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) {
    return 'text-muted-foreground/80'
  }
  if (line.startsWith('+')) {
    return 'bg-status-success-background text-status-success'
  }
  if (line.startsWith('-')) {
    return 'bg-destructive/10 text-destructive'
  }
  return 'text-muted-foreground'
}

function statusDecorationColor(statusChar: string): string {
  if (statusChar === 'U') {
    return STATUS_COLORS.untracked
  }
  if (statusChar.includes('A')) {
    return STATUS_COLORS.added
  }
  if (statusChar.includes('D')) {
    return STATUS_COLORS.deleted
  }
  if (statusChar.includes('R')) {
    return STATUS_COLORS.renamed
  }
  return STATUS_COLORS.modified
}

export function TaskFolderRepoCard({
  worktreeId,
  repo,
  showIncludeToggle,
  included,
  onToggleInclude,
  defaultExpanded,
  isPushing,
  onPushAndPr
}: TaskFolderRepoCardProps): React.JSX.Element {
  const t = useTranslate()
  const [expandedOverride, setExpandedOverride] = useState<boolean | null>(null)
  const [openFilePath, setOpenFilePath] = useState<string | null>(null)
  const [diffByPath, setDiffByPath] = useState<Record<string, string>>({})
  const [diffErrorByPath, setDiffErrorByPath] = useState<Record<string, unknown>>({})
  const [loadingDiffPath, setLoadingDiffPath] = useState<string | null>(null)
  const diffRequestSeqRef = useRef(0)

  const isExpanded = expandedOverride ?? defaultExpanded

  const loadFileDiff = (filePath: string, untracked: boolean): void => {
    const seq = ++diffRequestSeqRef.current
    setLoadingDiffPath(filePath)
    setDiffErrorByPath((prev) => {
      if (!Object.hasOwn(prev, filePath)) {
        return prev
      }
      const next = { ...prev }
      delete next[filePath]
      return next
    })
    void window.api.projects
      .getCompanionFileDiff({
        worktreeId,
        memberRootPath: repo.rootPath,
        filePath,
        untracked
      })
      .then(
        (res) => {
          if (diffRequestSeqRef.current !== seq) {
            return
          }
          setDiffByPath((prev) => ({
            ...prev,
            [filePath]:
              res.diff.trim() || t('sourceControl.multiRepo.emptyDiff', 'No textual diff available')
          }))
          setLoadingDiffPath(null)
        },
        (error) => {
          if (diffRequestSeqRef.current !== seq) {
            return
          }
          setDiffErrorByPath((prev) => ({ ...prev, [filePath]: error }))
          setLoadingDiffPath(null)
        }
      )
  }

  const handleToggleFileDiff = (filePath: string, untracked: boolean): void => {
    if (openFilePath === filePath) {
      setOpenFilePath(null)
      return
    }
    setOpenFilePath(filePath)
    loadFileDiff(filePath, untracked)
  }

  return (
    <section className={cn('transition-opacity', showIncludeToggle && !included && 'opacity-50')}>
      <div className="group/repo flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-accent/40">
        {showIncludeToggle ? (
          <Checkbox
            checked={included}
            onCheckedChange={() => onToggleInclude()}
            aria-label={t('sourceControl.multiRepo.includeRepo', 'Include {{name}} in batch', {
              name: repo.displayName
            })}
          />
        ) : null}
        <button
          type="button"
          onClick={() => setExpandedOverride(!isExpanded)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          {isExpanded ? (
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate text-xs font-semibold text-foreground">{repo.displayName}</span>
          {repo.branch ? (
            <SmartTruncate
              mode="path"
              text={repo.branch}
              className="min-w-12 flex-1 font-mono text-2xs text-muted-foreground"
            />
          ) : null}
        </button>

        {showIncludeToggle && !included ? (
          <span className="shrink-0 text-2xs text-muted-foreground">
            {t('sourceControl.multiRepo.excluded', 'Excluded')}
          </span>
        ) : null}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={isPushing}
              onClick={onPushAndPr}
              aria-label={t('sourceControl.multiRepo.pushPr', 'Push & PR')}
            >
              <GitPullRequest className="size-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">
            {t('sourceControl.multiRepo.pushPr', 'Push & PR')}
          </TooltipContent>
        </Tooltip>

        {!(repo.error && repo.changes.length === 0) ? (
          <span className="min-w-4 shrink-0 text-right text-2xs font-medium tabular-nums text-muted-foreground">
            {repo.changes.length}
          </span>
        ) : null}
      </div>

      {isExpanded ? (
        <div className="pb-1.5">
          {repo.error ? (
            (() => {
              const failure = describeLoadFailure(repo.error, repo.displayName, t, {
                title: t('emptyState.rightSidebar.repoReadFailed', 'Couldn’t read {{repo}}', {
                  repo: repo.displayName
                })
              })
              return (
                <EmptyState
                  size="row"
                  kind={failure.kind}
                  title={failure.title}
                  description={failure.description}
                  details={failure.details}
                />
              )
            })()
          ) : repo.changes.length === 0 ? (
            <p className="px-3 py-1 text-2xs text-muted-foreground">
              {t('sourceControl.multiRepo.clean', 'Working tree clean')}
            </p>
          ) : (
            <ul>
              {repo.changes.map((change) => {
                const isDiffOpen = openFilePath === change.path
                const diffText = Object.hasOwn(diffByPath, change.path)
                  ? diffByPath[change.path]
                  : undefined
                const statusChar = change.untracked
                  ? 'U'
                  : change.staged && change.unstaged
                    ? `${change.indexStatus}${change.worktreeStatus}`
                    : change.staged
                      ? change.indexStatus
                      : change.worktreeStatus
                const fileName = basename(change.path)
                const parentDir = dirname(change.path)
                const dirHint = parentDir === '.' ? '' : parentDir
                return (
                  <li key={change.path}>
                    <button
                      type="button"
                      onClick={() => handleToggleFileDiff(change.path, change.untracked)}
                      className={cn(
                        'flex w-full items-center gap-2 px-3 py-1 text-left transition-colors hover:bg-accent/60',
                        isDiffOpen && 'bg-accent/50'
                      )}
                    >
                      <FileTypeIcon filePath={change.path} className="size-3.5 shrink-0" />
                      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                        <SmartTruncate
                          mode="path"
                          text={fileName}
                          tooltipContent={change.path}
                          className="text-xs text-foreground"
                        />
                        {dirHint ? (
                          <SmartTruncate
                            mode="path"
                            text={dirHint}
                            tooltipContent={change.path}
                            className="flex-1 text-2xs text-muted-foreground/75"
                          />
                        ) : null}
                      </span>
                      <span
                        className="shrink-0 font-mono text-2xs font-semibold"
                        style={{ color: statusDecorationColor(statusChar) }}
                      >
                        {statusChar}
                      </span>
                    </button>
                    {isDiffOpen ? (
                      <div className="scrollbar-sleek mx-3 my-1 max-h-52 overflow-auto rounded-md border border-border/70 bg-background font-mono text-2xs leading-relaxed">
                        {loadingDiffPath === change.path ? (
                          <div className="flex items-center gap-1.5 px-2.5 py-2 text-muted-foreground">
                            <LoaderCircle className="size-3 animate-spin" />
                            {t('sourceControl.multiRepo.loadingDiff', 'Loading diff...')}
                          </div>
                        ) : Object.hasOwn(diffErrorByPath, change.path) ? (
                          (() => {
                            const failure = describeLoadFailure(
                              diffErrorByPath[change.path],
                              t('emptyState.rightSidebar.diffNoun', 'this diff'),
                              t,
                              {
                                title: t(
                                  'emptyState.rightSidebar.diffLoadFailed',
                                  'Couldn’t load this diff'
                                )
                              }
                            )
                            return (
                              <div className="font-sans">
                                <EmptyState
                                  size="row"
                                  kind={failure.kind}
                                  title={failure.title}
                                  description={failure.description}
                                  details={failure.details}
                                  primaryAction={{
                                    retry: true,
                                    onClick: () => loadFileDiff(change.path, change.untracked)
                                  }}
                                />
                              </div>
                            )
                          })()
                        ) : (
                          <pre className="py-1.5 whitespace-pre-wrap break-all">
                            {(diffText ?? '').split('\n').map((line, idx) => (
                              <div key={idx} className={cn('px-2.5', diffLineClass(line))}>
                                {line || ' '}
                              </div>
                            ))}
                          </pre>
                        )}
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  )
}
