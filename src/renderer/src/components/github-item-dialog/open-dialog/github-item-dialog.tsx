import { getTaskSourceCacheScope } from '../../../../../shared/work-items/task-source-context'
import { GitHubWorkItemTargetContext } from '../load-item-details/github-work-item-target-context'
import React, { useCallback, useEffect, useEffectEvent, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useAppStore } from '@/store/index'
import { findGithubIssueWorkspaceAttachment } from '@/lib/work-items/github/github-work-item-workspace-attachment'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { getWorktreeAttachmentLabel } from '@/lib/workspace/display/worktree-attachment-label'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { EmptyState } from '@/components/ui/EmptyState'
import { DuotoneAlertTriangle, DuotoneLockKeyhole } from '@/components/icons/duotone-icons'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { GitHubItemDialogProps } from '../load-item-details/github-item-dialog-types'
import { GitHubItemDialogIssueBody } from './github-item-dialog-issue-body'
import { GitHubItemDialogIssueHeader } from './github-item-dialog-issue-header'
import { GitHubItemDialogPRHeader } from './github-item-dialog-pr-header'
import { GitHubItemDialogPRTabs } from './github-item-dialog-pr-tabs'
import { GHEditSection } from '../edit-item-fields/gh-edit-section'
import { useGitHubWorkItemDetails } from '../load-item-details/use-github-work-item-details'
import { useGitHubItemDialogLinkCopy } from './use-github-item-dialog-link-copy'

export default function GitHubItemDialog(props: GitHubItemDialogProps): React.JSX.Element {
  const { workItem, sourceContext } = props
  const key = [
    props.repoId ?? workItem?.repoId,
    props.repoPath,
    workItem?.url,
    workItem?.type,
    workItem?.number,
    sourceContext ? getTaskSourceCacheScope(sourceContext) : ''
  ].join('\0')
  return <GitHubItemDialogItem key={key} {...props} />
}

function GitHubItemDialogItem({
  workItem,
  repoPath,
  repoId,
  sourceContext,
  initialTab,
  backLabel = 'Back',
  projectOrigin,
  hostShowsWorkspace = false,
  embedded = false,
  onUse,
  onReviewRequestsChange,
  onClose
}: GitHubItemDialogProps): React.JSX.Element {
  const t = useTranslate()
  const [localState, setLocalState] = useState<GitHubWorkItem['state']>(workItem?.state ?? 'open')
  const [localLabels, setLocalLabels] = useState<string[]>(workItem?.labels ?? [])
  const workItemId = workItem?.id
  const workItemState = workItem?.state
  const workItemLabels = workItem?.labels
  const effectiveRepoId = repoId ?? workItem?.repoId ?? null
  const allWorktrees = useAllWorktrees()
  const issueAttachedWorkspace = useMemo(
    () =>
      workItem?.type === 'issue'
        ? findGithubIssueWorkspaceAttachment(
            allWorktrees,
            effectiveRepoId,
            workItem.number,
            workItem.url
          )
        : null,
    [allWorktrees, effectiveRepoId, workItem]
  )
  const issueAttachedWorkspaceLabel = issueAttachedWorkspace
    ? getWorktreeAttachmentLabel(issueAttachedWorkspace)
    : null

  const handleOpenOrUseIssueWorkspace = useCallback(
    (item: GitHubWorkItem): void => {
      const currentAttached = findGithubIssueWorkspaceAttachment(
        useAppStore.getState().allWorktrees(),
        effectiveRepoId,
        item.number,
        item.url
      )
      if (!currentAttached) {
        onUse(item)
        return
      }

      const result = activateAndRevealWorktree(currentAttached.id, {
        navigationIntent: 'user-open'
      })
      if (result === false) {
        toast.error(
          translate(
            'auto.components.GitHubItemDialog.2ef631437e',
            'Unable to open the workspace attached to this issue.'
          )
        )
      }
    },
    [effectiveRepoId, onUse]
  )

  const {
    targetContext,
    refreshTask,
    refreshing,
    acceptedRefresh,
    canRefreshTask,
    refreshUnsupported,
    showRefreshTask,
    tab,
    setTab,
    canUseDetailsRepoContext,
    detailsCacheKey,
    details,
    loading,
    error,
    invalidOpenedItem,
    detailsLoaded,
    displayWorkItem,
    addressedWorkItem,
    appendOptimisticComment,
    invalidateCurrentDetailsCache,
    handlePRFileViewedChange,
    pendingViewedPaths,
    isIssuePage
  } = useGitHubWorkItemDetails({
    workItem,
    repoPath,
    effectiveRepoId,
    sourceContext,
    initialTab,
    projectOrigin,
    onRefreshAccepted: (item: GitHubWorkItem) => setLocalLabels(item.labels),
    onReviewRequestsChange
  })
  const { linkCopied, setLinkCopyButtonRef, handleCopyWorkItemLink } =
    useGitHubItemDialogLinkCopy(workItem)

  const resolvedWorkItemState = details?.item.state ?? workItemState
  // Why: the opening list row can be stale; the detail payload has authoritative state, so refresh the local edit UI from it.
  useEffect(() => {
    if (resolvedWorkItemState) {
      setLocalState(resolvedWorkItemState)
    }
  }, [workItemId, resolvedWorkItemState])
  // Chips follow the displayed item (its pending edits included), and only when its labels change.
  const displayedLabels = displayWorkItem?.labels ?? workItemLabels
  const syncLabels = useEffectEvent(() => {
    if (displayedLabels) {
      setLocalLabels(displayedLabels)
    }
  })
  const displayedLabelsKey = displayedLabels?.join('\0')
  useEffect(() => syncLabels(), [workItemId, displayedLabelsKey])

  // Why: a just-closed Radix overlay can leave `pointer-events: none` on <body>, killing header button clicks; poll a few frames to clear it.
  useEffect(() => {
    if (!workItem) {
      return
    }
    let cancelled = false
    let count = 0
    let frameId: number | null = null
    const tick = (): void => {
      frameId = null
      if (cancelled) {
        return
      }
      if (document.body.style.pointerEvents === 'none') {
        document.body.style.pointerEvents = ''
      }
      if (count++ < 5) {
        frameId = requestAnimationFrame(tick)
      }
    }
    tick()
    return () => {
      cancelled = true
      if (frameId !== null) {
        cancelAnimationFrame(frameId)
      }
    }
  }, [workItem])

  const content = workItem ? (
    <div className="flex h-full min-h-0 flex-col">
      {isIssuePage ? (
        <GitHubItemDialogIssueHeader
          workItem={addressedWorkItem ?? workItem}
          refreshTask={showRefreshTask ? refreshTask : undefined}
          refreshing={refreshing}
          canRefreshTask={canRefreshTask}
          refreshUnsupported={refreshUnsupported}
          backLabel={backLabel}
          onClose={onClose}
          linkCopied={linkCopied}
          setLinkCopyButtonRef={setLinkCopyButtonRef}
          handleCopyWorkItemLink={handleCopyWorkItemLink}
          issueAttachedWorkspace={issueAttachedWorkspace}
          handleOpenOrUseIssueWorkspace={handleOpenOrUseIssueWorkspace}
          onUse={onUse}
          localState={localState}
          effectiveRepoId={effectiveRepoId}
          repoPath={repoPath}
          issueAttachedWorkspaceLabel={issueAttachedWorkspaceLabel}
          // The issue body's edit section holds the Status control whenever it renders.
          statusEditable={!error && (canUseDetailsRepoContext || Boolean(projectOrigin))}
          hostShowsWorkspace={hostShowsWorkspace}
        />
      ) : (
        <GitHubItemDialogPRHeader
          workItem={workItem}
          backLabel={backLabel}
          onClose={onClose}
          localState={localState}
          issueAttachedWorkspaceLabel={issueAttachedWorkspaceLabel}
          effectiveRepoId={effectiveRepoId}
          repoPath={repoPath}
          onUse={onUse}
          linkCopied={linkCopied}
          setLinkCopyButtonRef={setLinkCopyButtonRef}
          handleCopyWorkItemLink={handleCopyWorkItemLink}
          embedded={embedded}
        />
      )}

      {!error && !isIssuePage && (canUseDetailsRepoContext || projectOrigin) && (
        <GHEditSection
          item={workItem}
          repoPath={repoPath}
          repoId={effectiveRepoId}
          sourceContext={sourceContext}
          projectOrigin={projectOrigin}
          localState={localState}
          localLabels={localLabels}
          onStateChange={setLocalState}
          onLabelsChange={setLocalLabels}
          onMutated={invalidateCurrentDetailsCache}
          assignees={details?.assignees ?? []}
          onUse={onUse}
          onOpenOrUse={handleOpenOrUseIssueWorkspace}
          attachedWorkspaceLabel={issueAttachedWorkspaceLabel}
        />
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        {error ? (
          invalidOpenedItem ? (
            <EmptyState
              size="page"
              kind="failed"
              picture={<DuotoneAlertTriangle size={48} />}
              title={t('emptyState.github.itemLoadFailed', 'Couldn’t load this item')}
              description={t(
                'emptyState.github.itemUnidentified',
                'Unable to identify this GitHub item. Open it again from Tasks.'
              )}
            />
          ) : (
            (() => {
              const failure = describeLoadFailure(
                error,
                t('emptyState.github.itemNoun', 'this item'),
                t,
                {
                  title: t('emptyState.github.itemLoadFailed', 'Couldn’t load this item'),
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
                    busy: loading || refreshing,
                    onClick: () => {
                      invalidateCurrentDetailsCache()
                      if (canRefreshTask) {
                        void refreshTask()
                      }
                    }
                  }}
                  details={failure.details}
                />
              )
            })()
          )
        ) : isIssuePage ? (
          <GitHubItemDialogIssueBody
            workItem={addressedWorkItem ?? workItem}
            acceptedRefresh={acceptedRefresh}
            displayWorkItem={displayWorkItem}
            repoPath={repoPath}
            effectiveRepoId={effectiveRepoId}
            sourceContext={sourceContext}
            projectOrigin={projectOrigin}
            details={details}
            detailsCacheKey={detailsCacheKey}
            loading={loading}
            detailsLoaded={detailsLoaded}
            localState={localState}
            localLabels={localLabels}
            onStateChange={setLocalState}
            onLabelsChange={setLocalLabels}
            onMutated={invalidateCurrentDetailsCache}
            onUse={onUse}
            onOpenOrUse={handleOpenOrUseIssueWorkspace}
            attachedWorkspaceLabel={issueAttachedWorkspaceLabel}
            onCommentAdded={appendOptimisticComment}
            onReviewRequestsChange={onReviewRequestsChange}
            canUseDetailsRepoContext={canUseDetailsRepoContext}
          />
        ) : (
          <GitHubItemDialogPRTabs
            workItem={displayWorkItem ?? workItem}
            displayWorkItem={displayWorkItem}
            repoPath={repoPath}
            effectiveRepoId={effectiveRepoId}
            sourceContext={sourceContext}
            projectOrigin={projectOrigin}
            details={details}
            detailsCacheKey={detailsCacheKey}
            loading={loading}
            detailsLoaded={detailsLoaded}
            localState={localState}
            onStateChange={setLocalState}
            onMutated={invalidateCurrentDetailsCache}
            onCommentAdded={appendOptimisticComment}
            onReviewRequestsChange={onReviewRequestsChange}
            tab={tab}
            setTab={setTab}
            pendingViewedPaths={pendingViewedPaths}
            onViewedChange={handlePRFileViewedChange}
          />
        )}
      </div>
    </div>
  ) : null

  return (
    <div
      data-testid="github-item-detail"
      className={
        embedded
          ? 'flex h-full min-h-0 flex-col overflow-hidden bg-background'
          : 'flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-border/50 bg-background shadow-sm'
      }
    >
      <GitHubWorkItemTargetContext.Provider value={targetContext}>
        {content}
      </GitHubWorkItemTargetContext.Provider>
    </div>
  )
}
