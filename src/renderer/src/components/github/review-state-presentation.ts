import { createElement } from 'react'
import { cn } from '@/lib/class-names'
import { statusInk, type StatusBadgeTone } from '@/components/ui/status-badge'
import type { CheckPresentationOutcome } from '../../../../shared/source-control/checks/provider-check-summary'
import {
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  type LucideIcon
} from 'lucide-react'
import type { HostedReviewState } from '../../../../shared/source-control/hosted-review/hosted-review-contracts'

/** Every review surface renders state from here; `unknown` means we have a number but no fetched state. */
export type ReviewStateForDisplay = HostedReviewState | 'unknown' | null | undefined

const REVIEW_TONES: Record<HostedReviewState, StatusBadgeTone> = {
  open: 'success',
  merged: 'merged',
  draft: 'neutral',
  closed: 'error'
}

export function getReviewStateTone(state: ReviewStateForDisplay): StatusBadgeTone {
  return state && state !== 'unknown' ? REVIEW_TONES[state] : 'neutral'
}

export function getCheckStatusTone(status: CheckPresentationOutcome | undefined): StatusBadgeTone {
  switch (status) {
    case 'failure':
      return 'error'
    case 'success':
      return 'success'
    case 'pending':
      return 'warning'
    case undefined:
    case 'unknown':
    case 'none':
    case 'cancelled':
    case 'neutral':
      return 'neutral'
  }
}

// Encode state in the glyph too; failing checks must not make a draft PR look closed.
export function getReviewStateIcon(state: ReviewStateForDisplay): LucideIcon | null {
  if (state === 'merged') {
    return GitMerge
  }
  if (state === 'closed') {
    return GitPullRequestClosed
  }
  if (state === 'draft') {
    return GitPullRequestDraft
  }
  return null
}

/** A PR with no confirmed state keeps its generic glyph and inherits the surrounding text color. */
export function ReviewStateIcon({
  state,
  className
}: {
  state: ReviewStateForDisplay
  className?: string
}) {
  return createElement(getReviewStateIcon(state) ?? GitPullRequest, {
    'aria-hidden': true,
    className: cn('size-3 shrink-0', state && statusInk[getReviewStateTone(state)], className)
  })
}
