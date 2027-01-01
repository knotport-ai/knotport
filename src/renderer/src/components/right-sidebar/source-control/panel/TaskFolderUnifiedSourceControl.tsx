import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GitCommitHorizontal, GitPullRequest } from 'lucide-react'
import type { TaskFolderMemberCheckout } from '../../../../../../shared/project/task-folder/task-folder-types'
import type { MultiRepoWorkspaceStatusSnapshot } from '../../../../../../shared/project/source-control/multi-repo-source-control-types'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  commitBatchCompanionRepos,
  commitSingleCompanionRepo,
  pushBatchCompanionRepos,
  pushSingleCompanionRepo
} from './task-folder-source-control-actions'
import { TaskFolderPrStatusBadge } from './TaskFolderPrStatusBadge'
import { TaskFolderRepoCard } from './TaskFolderRepoCard'
import { TaskFolderRepoFilterBar } from './TaskFolderRepoFilterBar'
import { TaskFolderReposUnread } from './TaskFolderReposUnread'
import { NoticeSlot } from '@/components/ui/notice-slot'

type TaskFolderUnifiedSourceControlProps = {
  worktreeId: string
  taskFolderRoot: string
  members: readonly TaskFolderMemberCheckout[]
  anchorCheckoutPath: string
  anchorContent: React.ReactNode
  /** Reports whether `anchorContent` (which owns CompareUnavailable) is currently mounted. */
  onAnchorMountedChange?: (mounted: boolean) => void
}

export function TaskFolderUnifiedSourceControl({
  worktreeId,
  taskFolderRoot,
  members,
  anchorCheckoutPath,
  anchorContent,
  onAnchorMountedChange
}: TaskFolderUnifiedSourceControlProps): React.JSX.Element {
  const t = useTranslate()
  const [snapshot, setSnapshot] = useState<MultiRepoWorkspaceStatusSnapshot | null>(null)
  const [selectedRepoRoot, setSelectedRepoRoot] = useState<string>('all')
  const [excludedRoots, setExcludedRoots] = useState<Record<string, boolean>>({})
  const [batchMessage, setBatchMessage] = useState('')
  const [commitMessages, setCommitMessages] = useState<Record<string, string>>({})
  const [batchRunning, setBatchRunning] = useState(false)
  const [committingRoot, setCommittingRoot] = useState<string | null>(null)
  const [pushingRoot, setPushingRoot] = useState<string | null>(null)
  const loadSeqRef = useRef(0)
  const [readFailed, setReadFailed] = useState(false)

  const loadStatus = useCallback(async (): Promise<void> => {
    const seq = ++loadSeqRef.current
    try {
      const next = await window.api.projects.getMultiRepoStatus({
        worktreeId,
        workspaceRoot: taskFolderRoot,
        explicitMembers: [...members],
        discoverNested: false
      })
      if (loadSeqRef.current === seq) {
        setSnapshot(next)
        setReadFailed(false)
      }
    } catch {
      // A refused read keeps the repositories already shown and says so once; with none shown yet,
      // the failed row says it instead of an empty list.
      if (loadSeqRef.current === seq) {
        setReadFailed(true)
      }
    }
  }, [worktreeId, taskFolderRoot, members])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  const anchorMounted = selectedRepoRoot === anchorCheckoutPath
  useEffect(() => {
    onAnchorMountedChange?.(anchorMounted)
  }, [anchorMounted, onAnchorMountedChange])

  const repositories = useMemo(() => snapshot?.repositories ?? [], [snapshot])
  const totalChanges = useMemo(
    () => repositories.reduce((sum, repo) => sum + repo.changes.length, 0),
    [repositories]
  )
  const includedRepos = useMemo(
    () => repositories.filter((repo) => !excludedRoots[repo.rootPath]),
    [repositories, excludedRoots]
  )
  const includedDirtyRepos = useMemo(
    () => includedRepos.filter((repo) => repo.changes.length > 0),
    [includedRepos]
  )
  const includedStagedRepos = useMemo(
    () => includedDirtyRepos.filter((repo) => repo.changes.some((change) => change.staged)),
    [includedDirtyRepos]
  )
  const excludedCount = repositories.length - includedRepos.length

  const toggleExclude = (rootPath: string): void => {
    setExcludedRoots((prev) => ({ ...prev, [rootPath]: !prev[rootPath] }))
  }

  const handleSingleCommit = async (
    rootPath: string,
    displayName: string,
    stagedOnly: boolean
  ): Promise<void> => {
    const message = (commitMessages[rootPath] ?? '').trim()
    if (!message || committingRoot || batchRunning) {
      return
    }
    setCommittingRoot(rootPath)
    await commitSingleCompanionRepo({
      worktreeId,
      rootPath,
      displayName,
      message,
      stagedOnly,
      t,
      onCommitted: () => setCommitMessages((prev) => ({ ...prev, [rootPath]: '' })),
      reload: loadStatus
    })
    setCommittingRoot(null)
  }

  const handleSinglePushAndPr = async (rootPath: string, displayName: string): Promise<void> => {
    if (pushingRoot || batchRunning) {
      return
    }
    setPushingRoot(rootPath)
    await pushSingleCompanionRepo({
      worktreeId,
      rootPath,
      displayName,
      t,
      reload: loadStatus
    })
    setPushingRoot(null)
  }

  const handleBatchCommit = async (): Promise<void> => {
    const message = batchMessage.trim()
    const stagedOnly = includedStagedRepos.length > 0
    const targetRepos = stagedOnly ? includedStagedRepos : includedDirtyRepos
    if (!message || targetRepos.length === 0 || batchRunning) {
      return
    }
    setBatchRunning(true)
    await commitBatchCompanionRepos({
      worktreeId,
      targetRepos,
      message,
      stagedOnly,
      t,
      onCommitted: () => setBatchMessage(''),
      reload: loadStatus
    })
    setBatchRunning(false)
  }

  const handleBatchPushAndPr = async (): Promise<void> => {
    if (includedRepos.length === 0 || batchRunning) {
      return
    }
    setBatchRunning(true)
    await pushBatchCompanionRepos({
      worktreeId,
      repos: includedRepos,
      t,
      reload: loadStatus
    })
    setBatchRunning(false)
  }

  const focusedRepo =
    selectedRepoRoot === 'all'
      ? null
      : (repositories.find((repo) => repo.rootPath === selectedRepoRoot) ?? null)

  const hasStagedInBatch = includedStagedRepos.length > 0
  const batchCommitLabel = hasStagedInBatch
    ? t('sourceControl.multiRepo.batchCommitStaged', 'Commit staged ({{count}})', {
        count: includedStagedRepos.length
      })
    : t('sourceControl.multiRepo.batchStageAllAndCommit', 'Stage all & commit ({{count}})', {
        count: includedDirtyRepos.length
      })
  const focusedHasStaged = Boolean(focusedRepo?.changes.some((change) => change.staged))
  const focusedCommitLabel = focusedHasStaged
    ? t('sourceControl.multiRepo.commitStaged', 'Commit staged')
    : t('sourceControl.multiRepo.stageAllAndCommit', 'Stage all & commit')

  return (
    <div className="flex flex-1 flex-col">
      <TaskFolderRepoFilterBar
        repositories={repositories}
        totalChanges={snapshot ? totalChanges : null}
        selectedRepoRoot={selectedRepoRoot}
        onSelectRepoRoot={setSelectedRepoRoot}
        onRefresh={() => void loadStatus()}
        refreshAside={!snapshot && readFailed && selectedRepoRoot !== anchorCheckoutPath}
        rightSlot={
          <TaskFolderPrStatusBadge
            repositories={repositories}
            members={members}
            onPushAndPr={(rootPath, displayName) =>
              void handleSinglePushAndPr(rootPath, displayName)
            }
          />
        }
      />

      <NoticeSlot open={snapshot !== null && readFailed}>
        <p role="status" className="px-3 py-2 text-2xs text-muted-foreground">
          {t(
            'emptyState.rightSidebar.reposRefreshFailed',
            'Couldn’t refresh repositories. Showing the last read.'
          )}
        </p>
      </NoticeSlot>
      {selectedRepoRoot === anchorCheckoutPath ? (
        anchorContent
      ) : !snapshot ? (
        <TaskFolderReposUnread failed={readFailed} onRetry={() => void loadStatus()} />
      ) : (
        <div className="flex flex-1 flex-col">
          <div className="space-y-2 border-b border-border/60 px-3 py-2.5">
            <Input
              value={focusedRepo ? (commitMessages[focusedRepo.rootPath] ?? '') : batchMessage}
              onChange={(event) => {
                const next = event.target.value
                if (focusedRepo) {
                  setCommitMessages((prev) => ({ ...prev, [focusedRepo.rootPath]: next }))
                } else {
                  setBatchMessage(next)
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  if (focusedRepo) {
                    void handleSingleCommit(
                      focusedRepo.rootPath,
                      focusedRepo.displayName,
                      focusedHasStaged
                    )
                  } else {
                    void handleBatchCommit()
                  }
                }
              }}
              placeholder={
                focusedRepo
                  ? t('sourceControl.multiRepo.commitPlaceholder', 'Commit message...')
                  : t(
                      'sourceControl.multiRepo.batchCommitPlaceholder',
                      'Commit message for {{count}} selected repo(s)...',
                      { count: includedDirtyRepos.length }
                    )
              }
              disabled={
                focusedRepo
                  ? committingRoot === focusedRepo.rootPath || focusedRepo.changes.length === 0
                  : batchRunning || includedDirtyRepos.length === 0
              }
            />
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                disabled={
                  focusedRepo
                    ? committingRoot === focusedRepo.rootPath ||
                      !(commitMessages[focusedRepo.rootPath] ?? '').trim() ||
                      focusedRepo.changes.length === 0
                    : batchRunning || !batchMessage.trim() || includedDirtyRepos.length === 0
                }
                onClick={() =>
                  focusedRepo
                    ? void handleSingleCommit(
                        focusedRepo.rootPath,
                        focusedRepo.displayName,
                        focusedHasStaged
                      )
                    : void handleBatchCommit()
                }
              >
                <GitCommitHorizontal className="size-3" />
                {focusedRepo ? focusedCommitLabel : batchCommitLabel}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={
                  focusedRepo
                    ? pushingRoot === focusedRepo.rootPath
                    : batchRunning || includedRepos.length === 0
                }
                onClick={() =>
                  focusedRepo
                    ? void handleSinglePushAndPr(focusedRepo.rootPath, focusedRepo.displayName)
                    : void handleBatchPushAndPr()
                }
              >
                <GitPullRequest className="size-3" />
                {focusedRepo
                  ? t('sourceControl.multiRepo.pushPr', 'Push & PR')
                  : t('sourceControl.multiRepo.batchPushPr', 'Push & PR ({{count}})', {
                      count: includedRepos.length
                    })}
              </Button>
            </div>
            {!focusedRepo ? (
              <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                <span>
                  {t(
                    'sourceControl.multiRepo.includedSummary',
                    '{{included}} of {{total}} repos included',
                    { included: includedRepos.length, total: repositories.length }
                  )}
                </span>
                {excludedCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setExcludedRoots({})}
                    className="font-medium text-foreground hover:underline"
                  >
                    {t('sourceControl.multiRepo.includeAll', 'Include all')}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {focusedRepo ? (
            <TaskFolderRepoCard
              key={`${worktreeId}:${focusedRepo.rootPath}`}
              worktreeId={worktreeId}
              repo={focusedRepo}
              showIncludeToggle={false}
              included
              onToggleInclude={() => {}}
              defaultExpanded
              isPushing={pushingRoot === focusedRepo.rootPath}
              onPushAndPr={() =>
                void handleSinglePushAndPr(focusedRepo.rootPath, focusedRepo.displayName)
              }
            />
          ) : (
            <div className="divide-y divide-border/50">
              {repositories.map((repo) => (
                <TaskFolderRepoCard
                  key={repo.rootPath}
                  worktreeId={worktreeId}
                  repo={repo}
                  showIncludeToggle
                  included={!excludedRoots[repo.rootPath]}
                  onToggleInclude={() => toggleExclude(repo.rootPath)}
                  defaultExpanded={repo.changes.length > 0}
                  isPushing={pushingRoot === repo.rootPath}
                  onPushAndPr={() => void handleSinglePushAndPr(repo.rootPath, repo.displayName)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
