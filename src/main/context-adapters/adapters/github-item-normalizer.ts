import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { ContextItem } from '../../../shared/context-adapters/types'

const SNIPPET_MAX_LEN = 280

export const GitHubUserSchema = lazyZodSchema(() =>
  z.object({
    login: z.string()
  })
)

export const GitHubRepositorySchema = lazyZodSchema(() =>
  z.object({
    full_name: z.string()
  })
)

export const GitHubIssuePayloadSchema = lazyZodSchema(() =>
  z.object({
    id: z.number(),
    number: z.number(),
    title: z.string(),
    body: z.string().nullable().optional(),
    state: z.string().optional(),
    html_url: z.string().optional(),
    user: GitHubUserSchema.nullable().optional(),
    assignees: z.array(GitHubUserSchema).optional(),
    labels: z.array(z.union([z.string(), z.object({ name: z.string().optional() })])).optional(),
    repository: GitHubRepositorySchema.optional(),
    repository_url: z.string().optional(),
    pull_request: z.record(z.string(), z.unknown()).optional(),
    created_at: z.string(),
    updated_at: z.string()
  })
)

export const GitHubIssueListSchema = lazyZodSchema(() => z.array(GitHubIssuePayloadSchema))

export const GitHubNotificationPayloadSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    reason: z.string().optional(),
    unread: z.boolean().optional(),
    updated_at: z.string(),
    repository: GitHubRepositorySchema,
    subject: z.object({
      title: z.string(),
      type: z.string(),
      url: z.string().nullable().optional(),
      latest_comment_url: z.string().nullable().optional()
    })
  })
)

export const GitHubNotificationListSchema = lazyZodSchema(() =>
  z.array(GitHubNotificationPayloadSchema)
)

export const GitHubCommentResponseSchema = lazyZodSchema(() =>
  z.object({
    id: z.number(),
    html_url: z.string().optional(),
    body: z.string().optional()
  })
)

export const GitHubCreateIssueResponseSchema = lazyZodSchema(() =>
  z.object({
    id: z.number(),
    number: z.number(),
    html_url: z.string().optional(),
    title: z.string().optional()
  })
)

export const GitHubReviewResponseSchema = lazyZodSchema(() =>
  z.object({
    id: z.number(),
    state: z.string().optional(),
    html_url: z.string().optional()
  })
)

function parseIsoTimestamp(iso: string): number {
  const parsed = Date.parse(iso)
  return Number.isNaN(parsed) ? Date.now() : parsed
}

function buildSnippet(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  return normalized.length > SNIPPET_MAX_LEN
    ? `${normalized.slice(0, SNIPPET_MAX_LEN - 1)}…`
    : normalized
}

function extractRepoFullName(issue: z.infer<typeof GitHubIssuePayloadSchema>): string {
  if (issue.repository?.full_name) {
    return issue.repository.full_name
  }
  if (issue.repository_url) {
    const match = /\/repos\/([^/]+\/[^/]+)$/.exec(issue.repository_url)
    if (match?.[1]) {
      return match[1]
    }
  }
  return 'unknown/repo'
}

export function normalizeGitHubIssue(
  accountId: string,
  issue: z.infer<typeof GitHubIssuePayloadSchema>
): ContextItem {
  const isPullRequest = Boolean(issue.pull_request)
  const repo = extractRepoFullName(issue)
  const body = issue.body ?? ''
  const author = issue.user?.login ?? 'unknown'
  const participants = Array.from(
    new Set([author, ...(issue.assignees ?? []).map((assignee) => assignee.login)])
  )
  const labels = (issue.labels ?? [])
    .map((label) => (typeof label === 'string' ? label : (label.name ?? '')))
    .filter((label) => label.length > 0)
  const updatedAt = parseIsoTimestamp(issue.updated_at)

  return {
    id: `github:${accountId}:${isPullRequest ? 'pr' : 'issue'}:${issue.id}`,
    connectorId: 'github',
    accountId,
    kind: isPullRequest ? 'pull_request' : 'issue',
    title: `[${repo}#${issue.number}] ${issue.title}`,
    snippet: buildSnippet(body || issue.title),
    body,
    authors: [author],
    participants,
    timestamp: updatedAt,
    sourceUrl: issue.html_url,
    threadId: `${repo}#${issue.number}`,
    metadata: {
      repo,
      number: issue.number,
      state: issue.state ?? 'open',
      labels,
      isPullRequest,
      updatedAtIso: issue.updated_at
    },
    updatedAt
  }
}

export function normalizeGitHubNotification(
  accountId: string,
  notification: z.infer<typeof GitHubNotificationPayloadSchema>
): ContextItem {
  const repo = notification.repository.full_name
  const updatedAt = parseIsoTimestamp(notification.updated_at)
  const summary = `${notification.subject.type}: ${notification.subject.title} (${notification.reason ?? 'update'})`

  return {
    id: `github:${accountId}:comment:${notification.id}`,
    connectorId: 'github',
    accountId,
    kind: 'comment',
    title: `[${repo}] ${notification.subject.title}`,
    snippet: buildSnippet(summary),
    body: summary,
    authors: [],
    participants: [],
    timestamp: updatedAt,
    sourceUrl: `https://github.com/${repo}`,
    threadId: `${repo}:${notification.subject.title}`,
    metadata: {
      repo,
      reason: notification.reason ?? 'subscribed',
      subjectType: notification.subject.type,
      unread: notification.unread ?? false,
      updatedAtIso: notification.updated_at
    },
    updatedAt
  }
}
