import type { TaskPageComposerActionsModel } from './use-task-page-composer-actions'
import '../github-item-dialog/load-item-details/work-item-details-cache'
import PullRequestPage from '@/components/pull-request-page/page/surface'
import GitHubItemDialog from '@/components/github-item-dialog/open-dialog/github-item-dialog'
import { useTranslate } from '@/i18n/use-translate'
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
  const t = useTranslate()
  const {
    settings,
    repoSelection,
    taskPickerGroups,
    taskSource,
    githubMode,
    gitlabView,
    dialogInitialTab,
    dialogWorkItem,
    dialogRepoPath,
    dialogSourceContext,
    accountBackedTaskSourceHostId,
    setDialogWorkItem,
    handleDialogReviewRequestsChange,
    closeTaskDetailPage,
    handleUseWorkItem,
    handleLaunchAddProjectAction
  } = model
  return taskSource === 'github' && dialogWorkItem ? (
    dialogWorkItem.type === 'pr' ? (
      <PullRequestPage
        workItem={dialogWorkItem}
        initialTab={dialogInitialTab}
        repoPath={dialogRepoPath}
        repoId={dialogWorkItem.repoId}
        sourceContext={dialogSourceContext}
        backLabel={t('auto.components.TaskPage.backToPullRequests', 'Pull requests')}
        onUse={(item) => {
          setDialogWorkItem(null)
          handleUseWorkItem(item)
        }}
        onReviewRequestsChange={handleDialogReviewRequestsChange}
        onClose={closeTaskDetailPage}
      />
    ) : (
      <GitHubItemDialog
        workItem={dialogWorkItem}
        initialTab={dialogInitialTab}
        repoPath={dialogRepoPath}
        repoId={dialogWorkItem.repoId}
        sourceContext={dialogSourceContext}
        backLabel={t('auto.components.TaskPage.backToGitHubList', 'GitHub list')}
        onUse={(item) => {
          setDialogWorkItem(null)
          handleUseWorkItem(item)
        }}
        onReviewRequestsChange={handleDialogReviewRequestsChange}
        onClose={closeTaskDetailPage}
      />
    )
  ) : taskSource === 'github' && githubMode === 'project' ? (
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
