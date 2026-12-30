import type { TaskPageComposerActionsModel } from '../../use-task-page-composer-actions'
import { useTranslate } from '@/i18n/use-translate'
import {
  LinearCustomViewTable,
  LinearCollectionNotice
} from '@/components/task-page/linear/projects/linear-project-view-surfaces'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { cn } from '@/lib/class-names'
import { LINEAR_CUSTOM_VIEW_TABLE_COLUMNS } from './linear-custom-view-table-content'
export function TaskPageLinearCustomViewList({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  const t = useTranslate()
  const {
    selectedLinearWorkspaceId,
    linearCustomViewsResult,
    linearCustomViewsLoading,
    linearCustomViewsError,
    openLinearCustomViewContext
  } = model
  return (
    // No frame and no header band: one hairline under the header, hairlines between rows.
    <div className="flex min-h-0 max-h-full flex-col overflow-hidden bg-background">
      <div
        className={cn(
          'grid h-8 flex-none items-center gap-3 border-b border-border/50 px-3 text-[11px] font-semibold text-muted-foreground',
          LINEAR_CUSTOM_VIEW_TABLE_COLUMNS
        )}
      >
        <span>{t('auto.components.TaskPage.9c57663908', 'View')}</span>
        <span>{t('auto.components.TaskPage.0aa8525950', 'Model')}</span>
        <span>{t('auto.components.TaskPage.a04fe7ba73', 'Visibility')}</span>
        <span>{t('auto.components.TaskPage.b4e10f096e', 'Owner')}</span>
        <span className="text-end">{t('auto.components.TaskPage.f362667d55', 'Updated')}</span>
        <span />
      </div>
      <div className="min-h-0 flex-1 overflow-x-auto overflow-y-auto scroll-stable scrollbar-sleek">
        {linearCustomViewsError ? (
          <div className="border-b border-border px-4 py-4 text-sm text-destructive">
            {linearCustomViewsError}
          </div>
        ) : null}
        <LinearCustomViewTable
          views={linearCustomViewsResult.items}
          loading={linearCustomViewsLoading}
          hasError={!!linearCustomViewsResult.errors?.length}
          workspaceSelection={selectedLinearWorkspaceId}
          onSelectView={openLinearCustomViewContext}
          onOpenView={(view) => {
            if (view.url) {
              openAppHttpLink(view.url)
            }
          }}
        />
      </div>
      <LinearCollectionNotice
        errors={linearCustomViewsResult.errors}
        hasMore={linearCustomViewsResult.hasMore}
        count={linearCustomViewsResult.items.length}
        kind="views"
      />
    </div>
  )
}
