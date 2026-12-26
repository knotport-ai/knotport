import { RailPageScroll } from '@/components/rail-page/RailPage'
import type { TaskPageComposerActionsModel } from '../../use-task-page-composer-actions'
import { useAppStore } from '@/store/index'
import { cn } from '@/lib/class-names'
import {
  GITHUB_TASK_HEADER_SURFACE_CLASS,
  GITHUB_TASK_STICKY_ID_HEADER_CLASS,
  GITHUB_TASK_STICKY_TITLE_HEADER_CLASS
} from '../../task-page-source-context'
import { useTranslate } from '@/i18n/use-translate'
import { EmptyState } from '@/components/ui/EmptyState'
import { DuotoneAlertTriangle, DuotoneLockKeyhole } from '@/components/icons/duotone-icons'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { TaskPageGitHubEmptyState, TaskPageGitHubSkeleton } from './TaskPageGitHubEmptyState'
import { TaskPageGitHubRows } from './Rows'
import { PaginationBar } from '../../PaginationBar'
import { TaskPageProjectsEmptyState } from '../../TaskPageProjectsEmptyState'
import { supersedeGitHubListScrollRestore } from './task-page-github-list-scroll-restore'
export function TaskPageGitHubList({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  const t = useTranslate()
  const {
    selectedRepos,
    taskPickerGroups,
    githubEmptyState,
    appliedTaskSearch,
    handleResetGithubTaskSearch,
    handleRefreshGithubTasks,
    handleLaunchAddProjectAction,
    githubListPending,
    tasksError,
    failedCount,
    githubUnavailable,
    githubResumeContextKey,
    pages,
    currentPage,
    setCurrentPage,
    currentPageRef,
    githubListScrollRef,
    githubListScrollTopRef,
    pendingGithubScrollRestoreRef,
    githubListRestoreWriteRef,
    loadingTargetPage,
    githubListRevalidating,
    taskListPositionRef,
    perRepoSourceState,
    unresolvedSourceRepos,
    retryingSourceKeys,
    handleRetryIssuesFetch,
    activeGithubTaskKind,
    filteredWorkItems,
    softHiddenVisibleCount,
    showGitHubTaskSkeletons,
    showPRManagementColumns,
    githubTaskGridClass,
    totalPages,
    handleLoadNextPage
  } = model
  const showNoProjectsEmptyState =
    taskPickerGroups.length === 0 &&
    !showGitHubTaskSkeletons &&
    filteredWorkItems.length === 0 &&
    !tasksError &&
    !githubUnavailable &&
    failedCount === 0 &&
    unresolvedSourceRepos.length === 0 &&
    perRepoSourceState.every((s) => !s.error)
  if (showNoProjectsEmptyState) {
    return (
      <div className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <TaskPageProjectsEmptyState onLaunchAction={handleLaunchAddProjectAction} />
      </div>
    )
  }
  return (
    // Join the table shell to filter chrome without a doubled seam.
    <div className="@container flex min-h-0 min-w-0 max-h-full flex-col overflow-hidden bg-background">
      <RailPageScroll
        containerGutter
        ref={githubListScrollRef}
        data-task-list-scroll="github"
        className="min-h-0 flex-initial overflow-auto scrollbar-sleek scrollbar-sleek-lg"
        onScroll={(event) => {
          const state = useAppStore.getState()
          if (state.activeView !== 'tasks' || state.taskPageData.openGitHubWorkItem) {
            return
          }
          const scrollTop = event.currentTarget.scrollTop
          // Ignore restore echoes but let real scrolls supersede pending restores so position saving can resume.
          if (
            !supersedeGitHubListScrollRestore({
              scrollTop,
              pendingRestoreRef: pendingGithubScrollRestoreRef,
              restoreWriteRef: githubListRestoreWriteRef
            })
          ) {
            return
          }
          githubListScrollTopRef.current = scrollTop
          taskListPositionRef.current = {
            contextKey: githubResumeContextKey,
            page: currentPageRef.current,
            scrollTop
          }
        }}
      >
        <div
          // Why: z-40 must beat the rows' sticky left cells (z-20); this stacking context's z sets the whole header's level.
          className={cn(
            'sticky top-0 z-40 grid h-8 gap-3 border-b border-border/50 rail-page-row-gutter text-2xs font-semibold text-muted-foreground [&>span]:flex [&>span]:items-center',
            GITHUB_TASK_HEADER_SURFACE_CLASS,
            githubTaskGridClass
          )}
        >
          <span className={GITHUB_TASK_STICKY_ID_HEADER_CLASS}>
            {t('auto.components.TaskPage.eb10c32872', 'ID')}
          </span>
          <span className={GITHUB_TASK_STICKY_TITLE_HEADER_CLASS}>
            {t('auto.components.TaskPage.5eccb3c841', 'Title / Context')}
          </span>
          {activeGithubTaskKind === 'issues' ? (
            <span>{t('auto.components.TaskPage.8aba10579d', 'Assignees')}</span>
          ) : null}
          {showPRManagementColumns ? (
            <>
              <span>{t('auto.components.TaskPage.f6fa3c97d0', 'Reviewers')}</span>
              <span>{t('auto.components.TaskPage.a7396b05c6', 'Checks')}</span>
              <span>{t('auto.components.TaskPage.443f7dd928', 'Merge')}</span>
            </>
          ) : (
            <span>{t('auto.components.TaskPage.154b0fa623', 'Status')}</span>
          )}
          <span className="justify-end">{t('auto.components.TaskPage.f362667d55', 'Updated')}</span>
          <span />
        </div>

        {tasksError
          ? (() => {
              const failure = describeLoadFailure(
                tasksError,
                t('emptyState.github.workNoun', 'GitHub work'),
                t,
                {
                  title: t('emptyState.github.workLoadFailed', 'Couldn’t load GitHub work'),
                  genericDescription: t('emptyState.nothingLost', 'Nothing was lost.')
                }
              )
              return (
                <EmptyState
                  size="page"
                  kind={failure.kind}
                  picture={
                    failure.kind === 'no-access' ? (
                      <DuotoneLockKeyhole size={48} />
                    ) : (
                      <DuotoneAlertTriangle size={48} />
                    )
                  }
                  title={failure.title}
                  description={failure.description}
                  secondaryAction={{
                    label: t('emptyState.retry', 'Try again'),
                    retry: true,
                    busy: githubListPending,
                    onClick: handleRefreshGithubTasks
                  }}
                  details={failure.details}
                />
              )
            })()
          : null}

        {!tasksError && githubUnavailable ? (
          // Why: name the GitHub outage explicitly so an empty list isn't misread as a Knotport bug; takes priority over the count banner.
          <div className="border-b border-border/50">
            <EmptyState
              size="row"
              kind="failed"
              title={t('emptyState.github.unreachable', 'Couldn’t reach GitHub')}
              primaryAction={{
                label: t('emptyState.retry', 'Try again'),
                retry: true,
                busy: githubListPending,
                onClick: handleRefreshGithubTasks
              }}
            />
          </div>
        ) : null}

        {!tasksError && !githubUnavailable && failedCount > 0 ? (
          // Why: per-repo partial-failure signal, distinct from a hard IPC reject (tasksError); the two are mutually exclusive.
          <div className="border-b border-border/50 bg-annotation-highlight/10 px-4 py-2.5 text-xs text-foreground">
            {t(
              'auto.components.TaskPage.projectsFailedToLoad',
              '{{failed}} of {{count}} projects failed to load',
              {
                failed: failedCount,
                count: selectedRepos.length,
                defaultValue_one: '{{failed}} of {{count}} project failed to load'
              }
            )}
          </div>
        ) : null}

        {perRepoSourceState
          .filter((s) => s.error)
          .map((s) => {
            const err = s.error!
            // Why: Retry re-fetches force=true via the shared refresh nonce, invalidating any still-failing in-flight request first.
            return (
              <div key={`source-err-${s.repoId}`} className="border-b border-border/50">
                <EmptyState
                  size="row"
                  kind="failed"
                  title={t(
                    'emptyState.github.repoIssuesLoadFailed',
                    'Couldn’t load issues from {{owner}}/{{repo}}',
                    { owner: err.source.owner, repo: err.source.repo }
                  )}
                  details={err.message}
                  primaryAction={{
                    label: t('emptyState.retry', 'Try again'),
                    retry: true,
                    busy: githubListPending || retryingSourceKeys.has(s.sourceKey),
                    onClick: () => handleRetryIssuesFetch(s.sourceKey)
                  }}
                />
              </div>
            )
          })}

        {unresolvedSourceRepos.map((r) => (
          // Why: null-source repos (#9660) render empty like genuine zero — name the repo and offer Retry so a transient resolve blip is recoverable.
          <div
            key={`source-unresolved-${r.repoId}`}
            className="border-b border-border/50 bg-muted/40"
          >
            <EmptyState
              size="row"
              kind="failed"
              title={t(
                'emptyState.github.sourceNotFound',
                'Couldn’t find a GitHub source for {{label}}',
                { label: r.label }
              )}
              primaryAction={{
                label: t('emptyState.retry', 'Try again'),
                retry: true,
                busy: githubListPending || retryingSourceKeys.has(r.sourceKey),
                onClick: () => handleRetryIssuesFetch(r.sourceKey)
              }}
            />
          </div>
        ))}

        {showGitHubTaskSkeletons ? (
          <TaskPageGitHubSkeleton
            githubTaskGridClass={githubTaskGridClass}
            showPRManagementColumns={showPRManagementColumns}
          />
        ) : null}

        {!showGitHubTaskSkeletons &&
        filteredWorkItems.length === 0 &&
        (softHiddenVisibleCount === 0 || totalPages <= 1) &&
        !tasksError &&
        !githubUnavailable &&
        failedCount === 0 &&
        unresolvedSourceRepos.length === 0 &&
        perRepoSourceState.every((s) => !s.error) ? (
          <TaskPageGitHubEmptyState
            selectedRepoCount={selectedRepos.length}
            githubEmptyState={githubEmptyState}
            appliedTaskSearch={appliedTaskSearch}
            onResetSearch={handleResetGithubTaskSearch}
          />
        ) : null}

        <TaskPageGitHubRows model={model} />
      </RailPageScroll>

      {/* Why: pagination sits outside the scroll container so it
                  remains pinned at the bottom of the panel rather than
                  hiding below the last row inside the scrolling region. */}
      {(filteredWorkItems.length > 0 || softHiddenVisibleCount > 0) &&
      !showGitHubTaskSkeletons &&
      totalPages > 1 ? (
        <div className="flex-none border-t border-border/50 bg-background">
          <PaginationBar
            currentPage={currentPage}
            totalPages={totalPages}
            loadingTarget={loadingTargetPage}
            disabled={githubListRevalidating}
            onPageChange={(page) => {
              pendingGithubScrollRestoreRef.current = null
              githubListScrollTopRef.current = 0
              if (githubListScrollRef.current) {
                githubListScrollRef.current.scrollTop = 0
              }
              if (pages[page] !== null && pages[page] !== undefined) {
                currentPageRef.current = page
                setCurrentPage(page)
              } else {
                void handleLoadNextPage(page)
              }
            }}
          />
        </div>
      ) : null}
    </div>
  )
}
