import { defineMethod } from '../../../core'
import { UploadGitHubAttachment } from '../../../../../../shared/rpc-contract/github/github-attachment-params'
import { claimClipboardImageUpload } from '../../clipboard/clipboard'
import {
  CreateIssue,
  Issue,
  IssueComment,
  UpdateIssue
} from '../../../../../../shared/rpc-contract/github/github-issue-params'
import { enforceGitHubPolicy } from './github-policy-guard'

export const GITHUB_ISSUE_METHODS = [
  defineMethod({
    name: 'github.uploadAttachment',
    permission: 'workspace',
    share: 'not-shared',
    params: UploadGitHubAttachment,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.uploadAttachment',
        params.target.kind === 'slug'
          ? { ownerRepo: { owner: params.target.owner, repo: params.target.repo } }
          : { repo: params.target.repo, ownerRepo: params.target.ownerRepo },
        // The upload's bytes belong to this caller and are gone by the time an owner answers.
        null
      )
      return ctx.runtime.uploadGitHubAttachment(
        params,
        claimClipboardImageUpload(params.uploadId, ctx),
        ctx.signal
      )
    }
  }),
  defineMethod({
    name: 'github.issue',
    permission: 'workspace',
    share: 'not-shared',
    params: Issue,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(ctx, 'read', 'github.issue', {
        repo: params.repo,
        ownerRepo: params.ownerRepo
      })
      return ctx.runtime.getRepoIssue(params.repo, params.number, params.ownerRepo)
    }
  }),
  defineMethod({
    name: 'github.createIssue',
    permission: 'workspace',
    share: 'not-shared',
    params: CreateIssue,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(ctx, 'write', 'github.createIssue', { repo: params.repo }, params)
      const fields =
        params.labels !== undefined || params.assignees !== undefined
          ? { labels: params.labels, assignees: params.assignees }
          : undefined
      return fields
        ? ctx.runtime.createRepoIssue(params.repo, params.title, params.body, fields)
        : ctx.runtime.createRepoIssue(params.repo, params.title, params.body)
    }
  }),
  defineMethod({
    name: 'github.updateIssue',
    permission: 'workspace',
    share: 'not-shared',
    params: UpdateIssue,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.updateIssue',
        {
          repo: params.repo,
          ownerRepo: params.ownerRepo
        },
        params
      )
      return ctx.runtime.updateRepoIssue(
        params.repo,
        params.number,
        params.updates,
        ...(params.ownerRepo ? ([params.ownerRepo] as const) : ([] as const))
      )
    }
  }),
  defineMethod({
    name: 'github.addIssueComment',
    permission: 'workspace',
    share: 'not-shared',
    params: IssueComment,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.addIssueComment',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return params.type
        ? ctx.runtime.addRepoIssueComment(
            params.repo,
            params.number,
            params.body,
            params.prRepo ?? null,
            params.type
          )
        : ctx.runtime.addRepoIssueComment(
            params.repo,
            params.number,
            params.body,
            params.prRepo ?? null
          )
    }
  })
]
