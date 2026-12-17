import type { TaskPageComposerActionsModel } from './use-task-page-composer-actions'
import { TaskPageListChrome } from './ListChrome'
import { TaskPageContent, TaskPageListDetail } from './Content'
import { RailPage, RailPageBody } from '@/components/rail-page/RailPage'
import { TaskBoardView } from './board/TaskBoardView'
import { useTaskBoardPreferences } from './board/task-board-preferences'

/** A list detail page from a deep link still opens above its provider list. */
function listDetailOpen(model: TaskPageComposerActionsModel): boolean {
  return (
    Boolean(model.dialogWorkItem) ||
    Boolean(model.gitlabDialogItem) ||
    Boolean(model.selectedLinearIssue) ||
    (model.taskSource === 'linear' &&
      (Boolean(model.selectedLinearProject) || Boolean(model.selectedLinearCustomView)))
  )
}

export function TaskPageFrame({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  const { view, source } = useTaskBoardPreferences()
  // Provider lists require a project. Keep local bot items available in a standalone profile.
  const localList =
    source === 'knotport' ||
    (source === 'all' &&
      model.taskPickerGroups.length === 0 &&
      !model.linearConnected &&
      !model.settings?.githubProjects?.activeProject)
  if ((view !== 'list' || localList) && !listDetailOpen(model)) {
    return (
      <RailPage>
        <TaskBoardView model={model} />
      </RailPage>
    )
  }
  return (
    <RailPage>
      <TaskPageListChrome model={model} />
      <RailPageBody className="relative">
        <TaskPageContent model={model} />
        <TaskPageListDetail model={model} />
      </RailPageBody>
    </RailPage>
  )
}
