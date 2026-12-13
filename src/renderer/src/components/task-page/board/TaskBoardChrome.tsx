import React, { useRef } from 'react'
import { AlertCircle, Plus, Search } from 'lucide-react'
import {
  RailPageHeader,
  RailPagePrimaryButton,
  RailPageRefreshButton
} from '@/components/rail-page/RailPageHeader'
import { RailPageToolbar, RailPageViews } from '@/components/rail-page/RailPageToolbar'
import { RailPageNotice } from '@/components/rail-page/RailPage'
import { RailPageSearch } from '@/components/rail-page/RailPageSearch'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { TaskPageComposerActionsModel } from '../use-task-page-composer-actions'
import { TaskPageSourceBar } from '../SourceBar'
import { TaskPageRepositoryScope } from '../RepositoryScope'
import { openTaskPageNewGitHubIssue } from '../github/issue-creation/open-new-github-issue'
import { TaskPageViewToggle } from './TaskPageViewToggle'
import {
  updateTaskBoardPreferences,
  type TaskBoardPreferences,
  type TaskBoardTab
} from './task-board-preferences'

export function TaskBoardChrome({
  model,
  preferences,
  search,
  onSearchChange,
  refreshing,
  onRefresh,
  errors
}: {
  model: TaskPageComposerActionsModel
  preferences: TaskBoardPreferences
  search: string
  onSearchChange: (value: string) => void
  refreshing: boolean
  onRefresh: () => void
  errors: readonly string[]
}): React.JSX.Element {
  const t = useTranslate()
  const searchRef = useRef<HTMLInputElement>(null)
  const showGitHubNew = preferences.source === 'github' || preferences.source === 'all'
  return (
    <>
      <RailPageHeader
        title={t('worktreeJumpPalette.tasksHeader', 'Tasks')}
        close={{
          label: t('auto.components.TaskPage.1a06219d5c', 'Close tasks'),
          tooltip: t('auto.components.TaskPage.4826fd1ad8', 'Close · Esc'),
          onClose: model.closeTaskPage
        }}
        scope={
          <>
            <TaskPageSourceBar
              model={model}
              board={{
                source: preferences.source,
                onSelect: (source) => updateTaskBoardPreferences({ source })
              }}
            />
            <TaskPageRepositoryScope model={model} />
          </>
        }
        actions={
          <div className="flex items-center gap-1.5" data-contextual-tour-target="tasks-actions">
            <TaskPageViewToggle />
            <RailPageRefreshButton
              busy={refreshing}
              onRefresh={onRefresh}
              label={t('taskBoard.refresh', 'Refresh board')}
            />
            {showGitHubNew ? (
              <RailPagePrimaryButton
                label={t('common.new', 'New')}
                icon={<Plus className="size-3.5" />}
                aria-label={t('auto.components.TaskPage.d3d0998b7d', 'New GitHub issue')}
                disabled={!model.newIssueTargetRepo}
                onClick={() => openTaskPageNewGitHubIssue(model)}
              />
            ) : null}
          </div>
        }
      />
      <RailPageToolbar
        start={
          <RailPageViews<TaskBoardTab>
            label={t('taskBoard.tabs.label', 'Board scope')}
            value={preferences.tab}
            onValueChange={(tab) => updateTaskBoardPreferences({ tab })}
            items={[
              { value: 'all', label: t('taskBoard.tabs.all', 'All work') },
              { value: 'mine', label: t('taskBoard.tabs.mine', 'Assigned to me') },
              { value: 'agents', label: t('taskBoard.tabs.agents', 'Agents') }
            ]}
          />
        }
        end={
          <RailPageSearch inputRef={searchRef} hasValue={Boolean(search)}>
            <div className="relative w-full min-w-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && search) {
                    event.preventDefault()
                    onSearchChange('')
                  }
                }}
                placeholder={t('taskBoard.search', 'Filter cards…')}
                density="compact"
                className="h-7 pl-8"
              />
            </div>
          </RailPageSearch>
        }
      />
      {errors.length > 0 ? (
        <RailPageNotice>
          <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <AlertCircle className="size-3.5 flex-none" />
            <span className="min-w-0 truncate">
              {t('taskBoard.partialError', 'Some sources could not load. Refresh to try again.')}
            </span>
          </div>
        </RailPageNotice>
      ) : null}
    </>
  )
}
