import type { z } from 'zod'
import type { ContextWriteAction } from '../../../shared/context-adapters/types'
import type { ContextWriteResult } from '../context-adapter'
import {
  LinearCommentCreateResponseSchema,
  LinearIssueCreateResponseSchema,
  LinearIssueUpdateResponseSchema
} from './linear-item-normalizer'

const CREATE_ISSUE_MUTATION = `
  mutation CreateIssue($teamId: String!, $title: String!, $description: String, $priority: Int) {
    issueCreate(input: { teamId: $teamId, title: $title, description: $description, priority: $priority }) {
      success
      issue { id identifier url }
    }
  }
`

const UPDATE_ISSUE_STATE_MUTATION = `
  mutation UpdateIssueState($issueId: String!, $stateId: String!) {
    issueUpdate(id: $issueId, input: { stateId: $stateId }) {
      success
      issue { id identifier url }
    }
  }
`

const ADD_COMMENT_MUTATION = `
  mutation AddComment($issueId: String!, $body: String!) {
    commentCreate(input: { issueId: $issueId, body: $body }) {
      success
      comment { id url }
    }
  }
`

export type LinearPostGraphql = <T extends { errors?: { message: string }[] }>(
  accessToken: string,
  query: string,
  variables: Record<string, unknown>,
  schema: z.ZodType<T>
) => Promise<T>

export async function executeLinearWriteAction(params: {
  accountId: string
  accessToken: string
  action: ContextWriteAction
  postGraphql: LinearPostGraphql
}): Promise<ContextWriteResult> {
  const { accountId, accessToken, action, postGraphql } = params

  switch (action.action) {
    case 'create_issue': {
      const teamId = String(action.payload.teamId ?? '').trim()
      const title = String(action.payload.title ?? '').trim()
      const description =
        typeof action.payload.description === 'string' ? action.payload.description : undefined
      const priority =
        typeof action.payload.priority === 'number' ? action.payload.priority : undefined
      if (!teamId || !title) {
        throw new Error('Linear create_issue requires "teamId" and "title"')
      }
      const res = await postGraphql(
        accessToken,
        CREATE_ISSUE_MUTATION,
        { teamId, title, description, priority },
        LinearIssueCreateResponseSchema
      )
      const created = res.data?.issueCreate
      if (!created?.success || !created.issue) {
        throw new Error('Linear create_issue mutation did not succeed')
      }
      return {
        ok: true,
        itemId: `linear:${accountId}:issue:${created.issue.id}`,
        sourceUrl: created.issue.url,
        data: { issueId: created.issue.id, identifier: created.issue.identifier }
      }
    }

    case 'update_issue_state': {
      const issueId = String(action.payload.issueId ?? '').trim()
      const stateId = String(action.payload.stateId ?? '').trim()
      if (!issueId || !stateId) {
        throw new Error('Linear update_issue_state requires "issueId" and "stateId"')
      }
      const res = await postGraphql(
        accessToken,
        UPDATE_ISSUE_STATE_MUTATION,
        { issueId, stateId },
        LinearIssueUpdateResponseSchema
      )
      const updated = res.data?.issueUpdate
      if (!updated?.success) {
        throw new Error('Linear update_issue_state mutation did not succeed')
      }
      return {
        ok: true,
        itemId: `linear:${accountId}:issue:${issueId}`,
        sourceUrl: updated.issue?.url,
        data: { issueId, stateId, identifier: updated.issue?.identifier }
      }
    }

    case 'add_comment': {
      const issueId = String(action.payload.issueId ?? '').trim()
      const body = String(action.payload.body ?? '').trim()
      if (!issueId || !body) {
        throw new Error('Linear add_comment requires "issueId" and "body"')
      }
      const res = await postGraphql(
        accessToken,
        ADD_COMMENT_MUTATION,
        { issueId, body },
        LinearCommentCreateResponseSchema
      )
      const created = res.data?.commentCreate
      if (!created?.success || !created.comment) {
        throw new Error('Linear add_comment mutation did not succeed')
      }
      return {
        ok: true,
        itemId: `linear:${accountId}:comment:${created.comment.id}`,
        sourceUrl: created.comment.url,
        data: { commentId: created.comment.id, issueId }
      }
    }

    default:
      throw new Error(`Unsupported Linear write action: ${action.action}`)
  }
}
