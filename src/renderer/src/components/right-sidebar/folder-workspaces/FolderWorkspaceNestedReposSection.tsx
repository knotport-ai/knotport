import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, GitBranch } from 'lucide-react'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import type { MultiRepoWorkspaceStatusSnapshot } from '../../../../../shared/project/source-control/multi-repo-source-control-types'
import { EmptyState } from '@/components/ui/EmptyState'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import { Badge } from '@/components/ui/badge'
import { SmartTruncate } from '@/components/ui/smart-truncate'

type FolderWorkspaceNestedReposSectionProps = {
  folderWorkspace: FolderWorkspace
  refreshTick: number
}

export function FolderWorkspaceNestedReposSection({
  folderWorkspace,
  refreshTick
}: FolderWorkspaceNestedReposSectionProps): React.JSX.Element | null {
  const t = useTranslate()
  // Kept with the folder it was read for, so another folder never shows it.
  const [shown, setShown] = useState<{
    folder: string
    snapshot: MultiRepoWorkspaceStatusSnapshot
  } | null>(null)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const latestRead = useRef(0)
  const [collapsedByRoot, setCollapsedByRoot] = useState<Record<string, boolean>>({})

  const isLocalFolder =
    !folderWorkspace.connectionId &&
    (!folderWorkspace.executionHostId ||
      folderWorkspace.executionHostId === LOCAL_EXECUTION_HOST_ID)

  const folder = folderWorkspace.folderPath
  const loadStatus = useCallback(async (): Promise<void> => {
    // Only the newest read speaks, so a slow older answer or refusal can't undo a newer one.
    const read = ++latestRead.current
    if (!isLocalFolder) {
      setShown(null)
      setRefreshFailed(false)
      return
    }
    try {
      const next = await window.api.projects.getMultiRepoStatus({
        workspaceRoot: folder,
        explicitMembers: folderWorkspace.taskFolderMembers,
        discoverNested: true
      })
      if (read === latestRead.current) {
        setShown({ folder, snapshot: next })
        setRefreshFailed(false)
      }
    } catch {
      // A refused read keeps the repositories already shown and says so once.
      if (read === latestRead.current) {
        setRefreshFailed(true)
      }
    }
  }, [isLocalFolder, folder, folderWorkspace.taskFolderMembers])
  const snapshot = shown?.folder === folder ? shown.snapshot : null

  useEffect(() => {
    void loadStatus()
  }, [loadStatus, refreshTick])

  if (!snapshot || snapshot.repositories.length === 0) {
    return null
  }

  return (
    <div className="space-y-2">
      <NoticeSlot open={refreshFailed}>
        <p role="status" className="px-1 text-2xs text-muted-foreground">
          {t(
            'emptyState.rightSidebar.reposRefreshFailed',
            'Couldn’t refresh repositories. Showing the last read.'
          )}
        </p>
      </NoticeSlot>
      <div className="px-1 text-2xs font-semibold text-muted-foreground">
        {t('sourceControl.multiRepo.heading', 'Workspace repositories ({{count}})', {
          count: snapshot.repositories.length
        })}
      </div>
      {snapshot.repositories.map((repo) => {
        const isCollapsed = collapsedByRoot[repo.rootPath] ?? repo.changes.length === 0
        return (
          <section
            key={repo.rootPath}
            className="overflow-hidden rounded-lg border border-border bg-card"
          >
            <button
              type="button"
              onClick={() =>
                setCollapsedByRoot((prev) => ({ ...prev, [repo.rootPath]: !isCollapsed }))
              }
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-accent"
            >
              {isCollapsed ? (
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate font-medium text-foreground">{repo.displayName}</span>
              {repo.branch ? (
                <span className="flex min-w-0 items-center gap-1 font-mono text-2xs text-muted-foreground">
                  <GitBranch className="size-3 shrink-0" />
                  <SmartTruncate mode="path" text={repo.branch} />
                </span>
              ) : null}
              {!(repo.error && repo.changes.length === 0) ? (
                <Badge variant="secondary" className="ml-auto shrink-0">
                  {repo.changes.length}
                </Badge>
              ) : null}
            </button>
            {!isCollapsed ? (
              <div className="border-t border-border px-3 py-2">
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
                        primaryAction={{ retry: true, onClick: () => void loadStatus() }}
                      />
                    )
                  })()
                ) : repo.changes.length === 0 ? (
                  <p className="text-2xs text-muted-foreground">
                    {t('sourceControl.multiRepo.clean', 'Working tree clean')}
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {repo.changes.map((change) => (
                      <li
                        key={change.path}
                        className="flex items-center justify-between gap-2 font-mono text-2xs"
                      >
                        <SmartTruncate mode="path" text={change.path} className="text-foreground" />
                        <span className="shrink-0 text-muted-foreground">
                          {change.untracked
                            ? 'U'
                            : change.staged && change.unstaged
                              ? `${change.indexStatus}${change.worktreeStatus}`
                              : change.staged
                                ? change.indexStatus
                                : change.worktreeStatus}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}
