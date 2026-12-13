import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { LinearIssueViewResumeState } from '../../../../shared/linear/issue-view-resume-state'
import type {
  TaskResumeState,
  TaskViewPresetId
} from '../../../../shared/ui-chrome/ui-chrome-types'
import type { LinearMode } from './task-page-localized-options'
import { resolveGitHubLandingPreset } from '../../../../shared/work-items/task-github-search'
import { getTaskPresetQuery } from '../../../../shared/work-items/task-preset-query'
import { loadLinearIssueView } from './linear/filters/linear-issue-view-storage'

export type InitialTaskPageResumeSnapshot = {
  readonly appliedSynchronously: boolean
  readonly githubMode: 'items' | 'project'
  readonly activeTaskPreset: TaskViewPresetId | null
  readonly githubItemsQuery: string
  readonly linearMode: LinearMode
  readonly linearQuery: string
  readonly linearIssueView: LinearIssueViewResumeState
}

export function resolveInitialTaskPageResumeSnapshot(input: {
  persistedUIReady: boolean
  settings: Pick<GlobalSettings, 'defaultTaskViewPreset'> | null | undefined
  taskResumeState: TaskResumeState | undefined
  fallbackTaskPreset: TaskViewPresetId
  fallbackTaskQuery: string
  loadLinearView?: () => LinearIssueViewResumeState
}): InitialTaskPageResumeSnapshot {
  const linearIssueView = (input.loadLinearView ?? loadLinearIssueView)()
  const appliedSynchronously = Boolean(input.persistedUIReady && input.settings)
  if (!appliedSynchronously) {
    return {
      appliedSynchronously: false,
      githubMode: 'items',
      activeTaskPreset: input.fallbackTaskPreset,
      githubItemsQuery: input.fallbackTaskQuery,
      linearMode: 'issues',
      linearQuery: '',
      linearIssueView
    }
  }
  const resume = input.taskResumeState
  const githubMode = resume?.githubMode ?? 'items'
  const preset = resume?.githubItemsPreset
  let activeTaskPreset: TaskViewPresetId | null
  let githubItemsQuery: string
  if (preset === null) {
    activeTaskPreset = null
    githubItemsQuery = resume?.githubItemsQuery ?? ''
  } else {
    activeTaskPreset = resolveGitHubLandingPreset(preset, input.settings?.defaultTaskViewPreset)
    githubItemsQuery = getTaskPresetQuery(activeTaskPreset)
  }
  return {
    appliedSynchronously: true,
    githubMode,
    activeTaskPreset,
    githubItemsQuery,
    linearMode: resume?.linearMode ?? 'issues',
    linearQuery: resume?.linearQuery ?? '',
    linearIssueView
  }
}
