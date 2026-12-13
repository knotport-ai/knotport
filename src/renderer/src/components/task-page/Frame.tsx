import type { TaskPageComposerActionsModel } from './use-task-page-composer-actions'
import { TaskPageListChrome } from './ListChrome'
import { TaskPageContent } from './Content'
import { RailPage, RailPageBody } from '@/components/rail-page/RailPage'
import { TaskBoardView } from './board/TaskBoardView'
import { useTaskBoardPreferences } from './board/task-board-preferences'

/** A list detail page (a deep link, say) still opens over board view; GitLab's dialog does not need to. */
function listDetailOpen(model: TaskPageComposerActionsModel): boolean {
  return (
    Boolean(model.dialogWorkItem) ||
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
  const { view } = useTaskBoardPreferences()
  if (view === 'board' && !listDetailOpen(model)) {
    return (
      <RailPage>
        <TaskBoardView model={model} />
      </RailPage>
    )
  }
  return (
    <RailPage>
      <TaskPageListChrome model={model} />
      <RailPageBody>
        <TaskPageContent model={model} />
      </RailPageBody>
    </RailPage>
  )
}
