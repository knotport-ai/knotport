import type { z } from 'zod'
import { normalizeAllowedGitHubRepos } from '../../../shared/context-adapters/permission-policy'
import type { ContextWriteAction } from '../../../shared/context-adapters/types'
import type { ContextWriteResult } from '../context-adapter'
import {
  GitHubCommentResponseSchema,
  GitHubCreateIssueResponseSchema,
  GitHubReviewResponseSchema
} from './github-item-normalizer'

export const GITHUB_API_BASE = 'https://api.github.com'

export type GitHubPostJson = <T>(
  url: string,
  accessToken: string,
  body: Record<string, unknown>,
  schema: z.ZodType<T>
) => Promise<T>

function parseRepoSlug(payload: Record<string, unknown>): {
  owner: string
  repo: string
  normalizedSlug: string
} {
  const explicitOwner = typeof payload.owner === 'string' ? payload.owner.trim() : ''
  const explicitRepo = typeof payload.repo === 'string' ? payload.repo.trim() : ''
  let owner = ''
  let repo = ''
  if (explicitOwner && explicitRepo && !explicitRepo.includes('/')) {
    owner = explicitOwner
    repo = explicitRepo
  } else {
    const slug = explicitRepo.includes('/') ? explicitRepo : ''
    const parts = slug.split('/')
    if (parts.length === 2) {
      owner = parts[0]?.trim() ?? ''
      repo = parts[1]?.trim() ?? ''
    }
  }
  if (!owner || !repo) {
    throw new Error('GitHub write action requires "owner" and "repo" (or "owner/repo")')
  }
  return { owner, repo, normalizedSlug: `${owner}/${repo}`.toLowerCase() }
}

/** Enforces per-bot repository pinning before any GitHub write HTTP request is issued. */
export function assertGitHubWriteRepoAllowed(
  normalizedSlug: string,
  allowedRepos?: readonly string[] | null,
  options?: { requireRepoAllowlist?: boolean }
): void {
  const hasAllowlist = allowedRepos !== undefined && allowedRepos !== null
  const normalized = hasAllowlist ? normalizeAllowedGitHubRepos(allowedRepos) : []
  if (options?.requireRepoAllowlist && normalized.length === 0) {
    throw new Error(
      `GitHub write to "${normalizedSlug}" rejected: auto_write requires a non-empty allowedRepos allowlist`
    )
  }
  if (hasAllowlist && !normalized.includes(normalizedSlug.toLowerCase())) {
    throw new Error(
      `GitHub repository "${normalizedSlug}" is not in this bot's allowedRepos allowlist`
    )
  }
}

export async function executeGitHubWriteAction(params: {
  accountId: string
  accessToken: string
  action: ContextWriteAction
  postJson: GitHubPostJson
  allowedRepos?: readonly string[] | null
  requireRepoAllowlist?: boolean
}): Promise<ContextWriteResult> {
  const { accountId, accessToken, action, postJson, allowedRepos, requireRepoAllowlist } = params

  switch (action.action) {
    case 'comment_issue': {
      const { owner, repo, normalizedSlug } = parseRepoSlug(action.payload)
      assertGitHubWriteRepoAllowed(normalizedSlug, allowedRepos, { requireRepoAllowlist })
      const issueNumber = Number(action.payload.issueNumber)
      const body = String(action.payload.body ?? '').trim()
      if (!Number.isInteger(issueNumber) || issueNumber <= 0 || !body) {
        throw new Error(
          'comment_issue requires positive integer "issueNumber" and non-empty "body"'
        )
      }
      const created = await postJson(
        `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${issueNumber}/comments`,
        accessToken,
        { body },
        GitHubCommentResponseSchema
      )
      return {
        ok: true,
        itemId: `github:${accountId}:comment:${created.id}`,
        sourceUrl: created.html_url,
        data: { commentId: created.id, owner, repo, issueNumber }
      }
    }

    case 'create_issue': {
      const { owner, repo, normalizedSlug } = parseRepoSlug(action.payload)
      assertGitHubWriteRepoAllowed(normalizedSlug, allowedRepos, { requireRepoAllowlist })
      const title = String(action.payload.title ?? '').trim()
      const body = typeof action.payload.body === 'string' ? action.payload.body : ''
      const labels = Array.isArray(action.payload.labels)
        ? action.payload.labels.filter((label): label is string => typeof label === 'string')
        : undefined
      if (!title) {
        throw new Error('create_issue requires non-empty "title"')
      }
      const created = await postJson(
        `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`,
        accessToken,
        { title, body, ...(labels ? { labels } : {}) },
        GitHubCreateIssueResponseSchema
      )
      return {
        ok: true,
        itemId: `github:${accountId}:issue:${created.id}`,
        sourceUrl: created.html_url,
        data: { issueId: created.id, number: created.number, owner, repo }
      }
    }

    case 'update_pr_review': {
      const { owner, repo, normalizedSlug } = parseRepoSlug(action.payload)
      assertGitHubWriteRepoAllowed(normalizedSlug, allowedRepos, { requireRepoAllowlist })
      const pullNumber = Number(action.payload.pullNumber)
      const event = String(action.payload.event ?? 'COMMENT').toUpperCase()
      const body = typeof action.payload.body === 'string' ? action.payload.body : ''
      if (
        !Number.isInteger(pullNumber) ||
        pullNumber <= 0 ||
        !['APPROVE', 'REQUEST_CHANGES', 'COMMENT'].includes(event)
      ) {
        throw new Error(
          'update_pr_review requires positive integer "pullNumber" and event APPROVE | REQUEST_CHANGES | COMMENT'
        )
      }
      const review = await postJson(
        `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${pullNumber}/reviews`,
        accessToken,
        { event, body },
        GitHubReviewResponseSchema
      )
      return {
        ok: true,
        itemId: `github:${accountId}:review:${review.id}`,
        sourceUrl: review.html_url,
        data: { reviewId: review.id, state: review.state ?? event, owner, repo, pullNumber }
      }
    }

    default:
      throw new Error(`Unsupported GitHub write action: ${action.action}`)
  }
}
