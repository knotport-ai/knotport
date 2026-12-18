import React from 'react'
import { WorkItemStateBadge } from '@/components/github/work-item-state-badge'
import type { GitHubWorkItemStatusItem } from './task-page-github-work-item-status'

export function TaskPageGitHubWorkItemStateBadge({
  item,
  className
}: {
  item: GitHubWorkItemStatusItem
  className?: string
}): React.JSX.Element {
  return <WorkItemStateBadge item={item} closedIssue="destructive" className={className} />
}
