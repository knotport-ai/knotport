import React from 'react'
import { ChartScatter, Kanban, List } from 'lucide-react'
import { SettingsSegmentedControl } from '@/components/settings/form-controls/SettingsSegmentedControl'
import { useTranslate } from '@/i18n/use-translate'
import {
  updateTaskBoardPreferences,
  useTaskBoardPreferences,
  type TaskPageView
} from './task-board-preferences'

export function TaskPageViewToggle(): React.JSX.Element {
  const t = useTranslate()
  const { view } = useTaskBoardPreferences()
  return (
    <div data-task-page-view-toggle="">
      <SettingsSegmentedControl<TaskPageView>
        size="sm"
        ariaLabel={t('taskBoard.view.label', 'Tasks layout')}
        value={view}
        onChange={(next) => updateTaskBoardPreferences({ view: next })}
        options={[
          {
            value: 'quadrant',
            label: (
              <span className="inline-flex items-center gap-1.5">
                <ChartScatter className="size-3.5" aria-hidden />
                {t('taskBoard.view.quadrant', 'Quadrant')}
              </span>
            )
          },
          {
            value: 'board',
            label: (
              <span className="inline-flex items-center gap-1.5">
                <Kanban className="size-3.5" aria-hidden />
                {t('taskBoard.view.board', 'Board')}
              </span>
            )
          },
          {
            value: 'list',
            label: (
              <span className="inline-flex items-center gap-1.5">
                <List className="size-3.5" aria-hidden />
                {t('taskBoard.view.list', 'List')}
              </span>
            )
          }
        ]}
      />
    </div>
  )
}
