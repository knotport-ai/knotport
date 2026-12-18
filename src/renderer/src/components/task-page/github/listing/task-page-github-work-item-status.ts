import { getReviewStateTone } from '@/components/github/review-state-presentation'
import { statusInk } from '@/components/ui/status-badge'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { GitHubWorkItem } from '../../../../../../shared/github/work-items/work-item-types'

export type GitHubWorkItemStatusItem = Pick<GitHubWorkItem, 'type' | 'state'>

export function getTaskPageGitHubWorkItemStateLabel(
  item: GitHubWorkItemStatusItem,
  t: Translate = translate
): string {
  if (item.type === 'pr') {
    if (item.state === 'merged') {
      return t('auto.components.github.pr.merge.state.83ecdbb4a6', 'Merged')
    }
    if (item.state === 'draft') {
      return t('auto.components.TaskPage.054bf695cc', 'Draft')
    }
    if (item.state === 'closed') {
      return t('auto.components.TaskPage.d09bf34db7', 'Closed')
    }
    return t('auto.components.TaskPage.606a85c774', 'Open')
  }

  return item.state === 'closed'
    ? t('auto.components.TaskPage.d09bf34db7', 'Closed')
    : t('auto.components.TaskPage.606a85c774', 'Open')
}

export function isTaskPageGitHubDraftPR(item: GitHubWorkItemStatusItem): boolean {
  return item.type === 'pr' && item.state === 'draft'
}

export function getTaskPageGitHubPRIconTone(item: GitHubWorkItemStatusItem): string {
  if (item.type !== 'pr') {
    return 'text-muted-foreground'
  }

  return statusInk[getReviewStateTone(item.state)]
}
