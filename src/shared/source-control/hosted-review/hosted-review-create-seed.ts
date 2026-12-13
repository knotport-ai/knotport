import { humanizeBranchSlug } from '../ai/naming/branch-name-from-work'
import type { HostedReviewCreationEligibility } from './hosted-review-contracts'
import { normalizeHostedReviewHeadRef } from './hosted-review-refs'

export function resolveCreateReviewDraftTitle({
  branch,
  eligibilityTitle
}: {
  branch: string
  eligibilityTitle?: string | null
}): string {
  const title = eligibilityTitle?.trim()
  if (title) {
    return title
  }
  const normalizedBranch = normalizeHostedReviewHeadRef(branch)
  const branchLeaf = (normalizedBranch.split('/').pop() ?? '').replace(/_/g, '-')
  return humanizeBranchSlug(branchLeaf) || normalizedBranch
}

export function resolveCreateReviewSeedText({
  branch,
  eligibility
}: {
  branch: string
  eligibility:
    | (Pick<HostedReviewCreationEligibility, 'title' | 'body'> &
        Partial<Pick<HostedReviewCreationEligibility, 'provider'>>)
    | null
}): { title: string; body: string } {
  return {
    title: resolveCreateReviewDraftTitle({ branch, eligibilityTitle: eligibility?.title }),
    body: eligibility?.body ?? ''
  }
}

export type CreateReviewSeedCommit = { subject: string; body?: string }

/**
 * GitHub's own default for a new pull request: one commit gives its subject and body; several give
 * the branch title and a list of their subjects. Commits are oldest first. Desktop still seeds from
 * the branch alone through resolveCreateReviewSeedText.
 */
export function resolveCreateReviewSeedFromCommits({
  commits,
  ...input
}: Parameters<typeof resolveCreateReviewSeedText>[0] & {
  commits: readonly CreateReviewSeedCommit[]
}): { title: string; body: string } {
  const seed = resolveCreateReviewSeedText(input)
  const hostTitle = input.eligibility?.title?.trim()
  const subjects = commits.map((commit) => commit.subject.trim()).filter(Boolean)
  if (subjects.length === 0) {
    return seed
  }
  if (subjects.length === 1) {
    return {
      title: hostTitle ? seed.title : subjects[0],
      body: seed.body.trim() ? seed.body : (commits[0].body?.trim() ?? '')
    }
  }
  return {
    title: seed.title,
    body: seed.body.trim() ? seed.body : subjects.map((subject) => `- ${subject}`).join('\n')
  }
}
