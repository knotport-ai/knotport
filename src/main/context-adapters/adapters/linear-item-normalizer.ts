import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { ContextItem } from '../../../shared/context-adapters/types'

const SNIPPET_MAX_LEN = 280

const LinearUserSchema = lazyZodSchema(() =>
  z.object({
    name: z.string(),
    email: z.string().optional()
  })
)

const LinearCommentNodeSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    body: z.string(),
    url: z.string().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
    user: LinearUserSchema.nullable().optional()
  })
)

export const LinearIssueNodeSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    identifier: z.string(),
    title: z.string(),
    description: z.string().nullable().optional(),
    url: z.string().optional(),
    priority: z.number().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
    state: z.object({ name: z.string() }).nullable().optional(),
    team: z.object({ id: z.string(), key: z.string(), name: z.string() }).nullable().optional(),
    assignee: LinearUserSchema.nullable().optional(),
    creator: LinearUserSchema.nullable().optional(),
    comments: z.object({ nodes: z.array(LinearCommentNodeSchema) }).optional()
  })
)

export const LinearIssuesSyncResponseSchema = lazyZodSchema(() =>
  z.object({
    data: z
      .object({
        issues: z.object({
          nodes: z.array(LinearIssueNodeSchema),
          pageInfo: z
            .object({
              hasNextPage: z.boolean().optional()
            })
            .optional()
        })
      })
      .optional(),
    errors: z.array(z.object({ message: z.string() })).optional()
  })
)

export const LinearIssueCreateResponseSchema = lazyZodSchema(() =>
  z.object({
    data: z
      .object({
        issueCreate: z.object({
          success: z.boolean(),
          issue: z
            .object({
              id: z.string(),
              identifier: z.string(),
              url: z.string().optional()
            })
            .nullable()
            .optional()
        })
      })
      .optional(),
    errors: z.array(z.object({ message: z.string() })).optional()
  })
)

export const LinearIssueUpdateResponseSchema = lazyZodSchema(() =>
  z.object({
    data: z
      .object({
        issueUpdate: z.object({
          success: z.boolean(),
          issue: z
            .object({
              id: z.string(),
              identifier: z.string().optional(),
              url: z.string().optional()
            })
            .nullable()
            .optional()
        })
      })
      .optional(),
    errors: z.array(z.object({ message: z.string() })).optional()
  })
)

export const LinearCommentCreateResponseSchema = lazyZodSchema(() =>
  z.object({
    data: z
      .object({
        commentCreate: z.object({
          success: z.boolean(),
          comment: z
            .object({
              id: z.string(),
              url: z.string().optional()
            })
            .nullable()
            .optional()
        })
      })
      .optional(),
    errors: z.array(z.object({ message: z.string() })).optional()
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

export function normalizeLinearIssueAndComments(
  accountId: string,
  issue: z.infer<typeof LinearIssueNodeSchema>
): ContextItem[] {
  const body = issue.description ?? ''
  const creator = issue.creator?.name ?? issue.assignee?.name ?? 'unknown'
  const participants = Array.from(
    new Set(
      [issue.creator?.name, issue.assignee?.name].filter(
        (entry): entry is string => typeof entry === 'string' && entry.length > 0
      )
    )
  )
  const updatedAt = parseIsoTimestamp(issue.updatedAt)

  const issueItem: ContextItem = {
    id: `linear:${accountId}:issue:${issue.id}`,
    connectorId: 'linear',
    accountId,
    kind: 'issue',
    title: `[${issue.identifier}] ${issue.title}`,
    snippet: buildSnippet(body || issue.title),
    body,
    authors: [creator],
    participants,
    timestamp: updatedAt,
    sourceUrl: issue.url,
    threadId: issue.id,
    metadata: {
      identifier: issue.identifier,
      state: issue.state?.name ?? null,
      teamKey: issue.team?.key ?? null,
      teamId: issue.team?.id ?? null,
      priority: issue.priority ?? null,
      updatedAtIso: issue.updatedAt
    },
    updatedAt
  }

  const commentItems: ContextItem[] = (issue.comments?.nodes ?? []).map((comment) => {
    const commentUpdatedAt = parseIsoTimestamp(comment.updatedAt)
    const commentAuthor = comment.user?.name ?? 'unknown'
    return {
      id: `linear:${accountId}:comment:${comment.id}`,
      connectorId: 'linear',
      accountId,
      kind: 'comment',
      title: `Comment on [${issue.identifier}] ${issue.title}`,
      snippet: buildSnippet(comment.body),
      body: comment.body,
      authors: [commentAuthor],
      participants: Array.from(new Set([...participants, commentAuthor])),
      timestamp: commentUpdatedAt,
      sourceUrl: comment.url ?? issue.url,
      threadId: issue.id,
      metadata: {
        issueId: issue.id,
        identifier: issue.identifier,
        updatedAtIso: comment.updatedAt
      },
      updatedAt: commentUpdatedAt
    }
  })

  return [issueItem, ...commentItems]
}
