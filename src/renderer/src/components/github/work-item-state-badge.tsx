import React from 'react'
import { StatusBadge, type StatusBadgeTone } from '@/components/ui/status-badge'
import { getStateLabel } from '@/components/github/work-item-state-presentation'
import { getReviewStateTone } from '@/components/github/review-state-presentation'
import type { GitHubWorkItem } from '../../../../shared/github/work-items/work-item-types'
import { useTranslate } from '@/i18n/use-translate'

/** Surfaces may treat closed issues as destructive or neutral; PR state tones stay fixed. */
export type ClosedIssueTone = 'destructive' | 'neutral'

type WorkItemState = Pick<GitHubWorkItem, 'type' | 'state'>

export function getWorkItemStateTone(
  item: WorkItemState,
  closedIssue: ClosedIssueTone
): StatusBadgeTone {
  if (item.type === 'issue' && item.state === 'closed' && closedIssue === 'neutral') {
    return 'neutral'
  }
  return getReviewStateTone(item.state)
}

export function WorkItemStateBadge({
  item,
  className,
  closedIssue
}: {
  item: WorkItemState
  className?: string
  closedIssue: ClosedIssueTone
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <StatusBadge
      variant="wash"
      tone={getWorkItemStateTone(item, closedIssue)}
      className={className}
    >
      {getStateLabel(item, t)}
    </StatusBadge>
  )
}
