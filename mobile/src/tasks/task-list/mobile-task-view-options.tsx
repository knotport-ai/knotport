import type { TaskProvider } from '../../../../src/shared/work-items/task-providers'
import type { Translate } from '../../i18n/mobile-i18n'

export const PROVIDER_LABELS: Record<TaskProvider, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  linear: 'Linear'
}

export function providerEmptyLabel(t: Translate, provider: TaskProvider): string {
  switch (provider) {
    case 'github':
      return t('tasks.taskViewOptions.noGitHubTasks', 'No GitHub tasks')
    case 'gitlab':
      return t('tasks.taskViewOptions.noGitLabTasks', 'No GitLab tasks')
    case 'linear':
      return t('tasks.taskViewOptions.noLinearTasks', 'No Linear tasks')
  }
}
