import { useAppStore } from '@/store/index'
import { effectiveIssueSource } from '@/components/github/IssueSourceSelector'
import { resolveNewIssueOpenSeed } from '@/components/task-page/task-page-new-issue-draft'
import type { TaskPageComposerActionsModel } from '../../use-task-page-composer-actions'

type NewGitHubIssueModel = Pick<
  TaskPageComposerActionsModel,
  | 'selectedRepos'
  | 'setNewIssueTitle'
  | 'setNewIssueBody'
  | 'setNewIssueLabels'
  | 'setNewIssueAssignees'
  | 'setNewIssueRepoId'
  | 'setNewIssueOpen'
>

/** The Tasks New button for GitHub; the list and the board share it. */
export function openTaskPageNewGitHubIssue(model: NewGitHubIssueModel): void {
  const { selectedRepos } = model
  // Why: restore a non-empty draft (accidental dismissal recoverable); empty default guards a stale draft after a repo change.
  const seed = resolveNewIssueOpenSeed({
    draft: useAppStore.getState().newIssueDraft,
    selectedRepoIds: selectedRepos.map((r) => r.id),
    issueSourceForRepo: (repoId) =>
      effectiveIssueSource(selectedRepos.find((r) => r.id === repoId)?.issueSourcePreference)
  })
  model.setNewIssueTitle(seed.title)
  model.setNewIssueBody(seed.body)
  model.setNewIssueLabels(seed.labels)
  model.setNewIssueAssignees(seed.assignees)
  model.setNewIssueRepoId(seed.repoId)
  model.setNewIssueOpen(true)
}
