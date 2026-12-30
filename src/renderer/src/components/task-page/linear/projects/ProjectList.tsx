import type { TaskPageComposerActionsModel } from '../../use-task-page-composer-actions'
import { useTranslate } from '@/i18n/use-translate'
import {
  LinearProjectTable,
  LinearCollectionNotice
} from '@/components/task-page/linear/projects/linear-project-view-surfaces'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { cn } from '@/lib/class-names'
import { LINEAR_PROJECT_TABLE_COLUMNS } from './linear-project-table-content'
export function TaskPageLinearProjectList({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  const t = useTranslate()
  const {
    selectedLinearWorkspaceId,
    linearProjectsResult,
    linearProjectsLoading,
    linearProjectsError,
    setLinearProjectTab,
    openLinearProjectContext
  } = model
  return (
    // No frame and no header band: one hairline under the header, hairlines between rows.
    <div className="flex min-h-0 max-h-full flex-col overflow-hidden bg-background">
      <div
        className={cn(
          'grid h-8 flex-none items-center gap-3 border-b border-border/50 px-3 text-[11px] font-semibold text-muted-foreground',
          LINEAR_PROJECT_TABLE_COLUMNS
        )}
      >
        <span>{t('auto.components.TaskPage.00022ec0ba', 'Project')}</span>
        <span>{t('auto.components.TaskPage.154b0fa623', 'Status')}</span>
        <span>{t('auto.components.TaskPage.8a07f21e76', 'Health')}</span>
        <span>{t('auto.components.TaskPage.c8d5bec5f7', 'Priority')}</span>
        <span>{t('auto.components.TaskPage.34da8ac06c', 'Lead')}</span>
        <span>{t('auto.components.TaskPage.7da41c9225', 'Target')}</span>
        <span className="text-end">{t('auto.components.TaskPage.dfc0c79bd8', 'Issues')}</span>
        <span />
      </div>
      <div className="min-h-0 flex-1 overflow-x-auto overflow-y-auto scroll-stable scrollbar-sleek">
        {linearProjectsError ? (
          <div className="border-b border-border px-4 py-4 text-sm text-destructive">
            {linearProjectsError}
          </div>
        ) : null}
        <LinearProjectTable
          projects={linearProjectsResult.items}
          loading={linearProjectsLoading}
          hasError={!!linearProjectsResult.errors?.length}
          workspaceSelection={selectedLinearWorkspaceId}
          onSelectProject={openLinearProjectContext}
          onOpenProject={(project) => {
            if (project.url) {
              openAppHttpLink(project.url)
            }
          }}
          onUseProjectIssues={(project) => {
            openLinearProjectContext(project)
            setLinearProjectTab('issues')
          }}
        />
      </div>
      <LinearCollectionNotice
        errors={linearProjectsResult.errors}
        hasMore={linearProjectsResult.hasMore}
        count={linearProjectsResult.items.length}
        kind="projects"
      />
    </div>
  )
}
