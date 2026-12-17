import type { TaskPageComposerActionsModel } from './use-task-page-composer-actions'
import '../github-item-dialog/load-item-details/work-item-details-cache'
import PullRequestPage from '@/components/pull-request-page/page/surface'
import GitHubItemDialog from '@/components/github-item-dialog/open-dialog/github-item-dialog'
import LinearIssueWorkspace from './linear/issue-workspace/LinearIssueWorkspace'
import { TaskDetailOverlay } from './TaskDetailOverlay'
import { TaskPageGitLabDialog } from './gitlab/Dialog'
import ProjectViewWrapper from '@/components/github-project/ProjectViewWrapper'
import { TaskPageGitHubList } from './github/listing/List'
import { TaskPageGitLabTodoList } from './gitlab/TodoList'
import { TaskPageGitLabItemList } from './gitlab/ItemList'
import { TaskPageLinearContent } from './linear/Content'
import { TaskPageProjectsEmptyState } from './TaskPageProjectsEmptyState'
export function TaskPageContent({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  const {
    settings,
    repoSelection,
    taskPickerGroups,
    taskSource,
    githubMode,
    gitlabView,
    accountBackedTaskSourceHostId,
    handleLaunchAddProjectAction
  } = model
  return taskSource === 'github' && githubMode === 'project' ? (
    taskPickerGroups.length === 0 && !settings?.githubProjects?.activeProject ? (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <TaskPageProjectsEmptyState onLaunchAction={handleLaunchAddProjectAction} />
      </div>
    ) : (
      // Flush with the page like every rail list: no inset card around the project view.
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <ProjectViewWrapper
          selectedRepoIds={repoSelection}
          sourceHostId={accountBackedTaskSourceHostId}
        />
      </div>
    )
  ) : taskSource === 'github' ? (
    // Join the table shell to the filter chrome without a doubled seam.
    <TaskPageGitHubList model={model} />
  ) : taskSource === 'gitlab' && gitlabView === 'todos' ? (
    <TaskPageGitLabTodoList model={model} />
  ) : taskSource === 'gitlab' ? (
    <TaskPageGitLabItemList model={model} />
  ) : (
    <TaskPageLinearContent model={model} />
  )
}

export function TaskPageListDetail({ model }: { model: TaskPageComposerActionsModel }) {
  const {
    taskSource,
    dialogInitialTab,
    dialogWorkItem,
    dialogRepoPath,
    dialogSourceContext,
    handleDialogReviewRequestsChange,
    closeTaskDetailPage,
    handleUseWorkItem,
    selectedLinearIssue
  } = model
  if (!model.taskPageActive) {
    return null
  }
  if (taskSource === 'github' && dialogWorkItem) {
    const Detail = dialogWorkItem.type === 'pr' ? PullRequestPage : GitHubItemDialog
    return (
      <TaskDetailOverlay itemKey={dialogWorkItem.url} onClose={closeTaskDetailPage}>
        <Detail
          workItem={dialogWorkItem}
          initialTab={dialogInitialTab}
          repoPath={dialogRepoPath}
          repoId={dialogWorkItem.repoId}
          sourceContext={dialogSourceContext}
          backLabel={null}
          embedded
          onUse={(item) => {
            closeTaskDetailPage()
            handleUseWorkItem(item)
          }}
          onReviewRequestsChange={handleDialogReviewRequestsChange}
          onClose={closeTaskDetailPage}
        />
      </TaskDetailOverlay>
    )
  }
  if (taskSource === 'linear' && selectedLinearIssue) {
    return (
      <TaskDetailOverlay itemKey={selectedLinearIssue.id} onClose={closeTaskDetailPage}>
        <LinearIssueWorkspace
          issue={selectedLinearIssue}
          variant="page"
          backLabel={null}
          onUse={model.handleUseLinearItem}
          onOpenIssue={(issue) => model.setSelectedLinearIssue(issue, { allowOutsideList: true })}
          onClose={closeTaskDetailPage}
          sourceContext={model.linearDetailSourceContext}
        />
      </TaskDetailOverlay>
    )
  }
  return model.gitlabDialogItem ? <TaskPageGitLabDialog model={model} /> : null
}
