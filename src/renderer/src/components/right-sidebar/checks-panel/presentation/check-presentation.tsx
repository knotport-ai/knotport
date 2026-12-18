import React from 'react'
import { getCheckConclusion } from '@/components/github/pr-check-counts'
import {
  AlertTriangle,
  CircleCheck,
  CircleX,
  LoaderCircle,
  CircleDashed,
  CircleMinus,
  GitPullRequest
} from 'lucide-react'
import type { PRCheckDetail } from '../../../../../../shared/github/checks/check-types'

export const PullRequestIcon = GitPullRequest

export function checkPresentationKey(check: PRCheckDetail): string {
  return check.gitlabAllowedFailure === true && check.conclusion === 'neutral'
    ? 'gitlabAllowedFailure'
    : getCheckConclusion(check)
}

export const CHECK_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  gitlabAllowedFailure: AlertTriangle,
  success: CircleCheck,
  failure: CircleX,
  pending: LoaderCircle,
  cancelled: CircleX,
  skipped: CircleMinus,
  neutral: CircleDashed,
  timed_out: CircleX,
  action_required: AlertTriangle,
  stale: CircleDashed
}

export const CHECK_COLOR: Record<string, string> = {
  gitlabAllowedFailure: 'text-amber-500',
  success: 'text-emerald-500',
  failure: 'text-rose-500',
  pending: 'text-amber-500',
  cancelled: 'text-muted-foreground/60',
  skipped: 'text-muted-foreground/60',
  neutral: 'text-muted-foreground',
  timed_out: 'text-rose-500',
  action_required: 'text-amber-500',
  stale: 'text-muted-foreground'
}
