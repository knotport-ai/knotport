import React from 'react'
import { FolderOpen, Globe, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { AddProjectMenuAction } from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'

/** Option P2: minimal centered 3-pill onboarding empty state when Tasks has no projects. */
export function TaskPageProjectsEmptyState({
  onLaunchAction
}: {
  onLaunchAction: (action: AddProjectMenuAction) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div
      data-task-projects-empty-state=""
      className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center"
    >
      <p className="text-sm font-semibold text-foreground">
        {t('auto.components.taskPageEmptyState.noProjectsAddedTitle', 'No projects added yet')}
      </p>
      <p className="mt-1.5 max-w-[280px] text-xs text-muted-foreground">
        {t(
          'auto.components.taskPageEmptyState.noProjectsAddedDescription',
          'Add a GitHub or local project so Knotport can list PRs, Issues, and Projects.'
        )}
      </p>
      <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
        <Button type="button" variant="default" size="pill" onClick={() => onLaunchAction('clone')}>
          <Globe aria-hidden="true" />
          <span>{t('auto.components.taskPageEmptyState.cloneGitHubAction', 'Clone GitHub')}</span>
        </Button>
        <Button
          type="button"
          variant="secondary-pill"
          size="pill"
          onClick={() => onLaunchAction('browse')}
        >
          <FolderOpen aria-hidden="true" />
          <span>{t('auto.components.taskPageEmptyState.localFolderAction', 'Local folder')}</span>
        </Button>
        <Button
          type="button"
          variant="secondary-pill"
          size="pill"
          onClick={() => onLaunchAction('create')}
        >
          <Plus aria-hidden="true" />
          <span>{t('auto.components.taskPageEmptyState.newProjectAction', 'New project')}</span>
        </Button>
      </div>
    </div>
  )
}
