import { TaskDetailOverlay } from '../TaskDetailOverlay'
import type { TaskPageComposerActionsModel } from '../use-task-page-composer-actions'
import GitLabItemDialog from '@/components/gitlab-item-dialog/GitLabItemDialog'
export function TaskPageGitLabDialog({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  const {
    gitlabDialogItem,
    closeGitLabDialog,
    gitlabDialogRepo,
    gitlabDialogSourceContext,
    handleUseGitLabItem
  } = model
  if (!gitlabDialogItem) {
    return null
  }
  return (
    <TaskDetailOverlay itemKey={gitlabDialogItem.url} onClose={closeGitLabDialog}>
      <GitLabItemDialog
        embedded
        item={gitlabDialogItem}
        // Use the clicked item’s repo because GitLab results can span multiple repos.
        repoPath={gitlabDialogRepo?.path ?? null}
        repoId={gitlabDialogItem?.repoId ?? null}
        sourceContext={gitlabDialogSourceContext}
        onCreateWorkspace={(item) => {
          closeGitLabDialog()
          handleUseGitLabItem(item)
        }}
        onClose={closeGitLabDialog}
      />
    </TaskDetailOverlay>
  )
}
