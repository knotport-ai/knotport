import { defineMethod } from '../../../core'
import {
  MarkPrDraft,
  MarkPrReadyForReview,
  MergePr,
  PRReviewComment,
  PRReviewCommentReply,
  RemovePrReviewers,
  RequestPrReviewers,
  SetPrAutoMerge,
  UpdatePr,
  UpdatePrState,
  UpdatePrTitle
} from '../../../../../../shared/rpc-contract/github/github-pull-request-update-params'
import { enforceGitHubPolicy } from './github-policy-guard'

export const GITHUB_PULL_REQUEST_UPDATE_METHODS = [
  defineMethod({
    name: 'github.updatePRTitle',
    permission: 'workspace',
    share: 'not-shared',
    params: UpdatePrTitle,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.updatePRTitle',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.updateRepoPRTitle(
        params.repo,
        params.prNumber,
        params.title,
        params.prRepo ?? null
      )
    }
  }),
  defineMethod({
    name: 'github.updatePR',
    permission: 'workspace',
    share: 'not-shared',
    params: UpdatePr,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.updatePR',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.updateRepoPRDetails(
        params.repo,
        params.prNumber,
        params.updates,
        params.prRepo ?? null
      )
    }
  }),
  defineMethod({
    name: 'github.mergePR',
    permission: 'workspace',
    share: 'not-shared',
    params: MergePr,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.mergePR',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.mergeRepoPR(
        params.repo,
        params.prNumber,
        params.method,
        params.prRepo ?? null,
        params.expectedHeadSha
      )
    }
  }),
  defineMethod({
    name: 'github.setPRAutoMerge',
    permission: 'workspace',
    share: 'not-shared',
    params: SetPrAutoMerge,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.setPRAutoMerge',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.setRepoPRAutoMerge(
        params.repo,
        params.prNumber,
        params.enabled,
        params.method,
        params.prRepo ?? null
      )
    }
  }),
  defineMethod({
    name: 'github.updatePRState',
    permission: 'workspace',
    share: 'not-shared',
    params: UpdatePrState,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.updatePRState',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.updateRepoPRState(
        params.repo,
        params.prNumber,
        params.updates,
        params.prRepo ?? null
      )
    }
  }),
  defineMethod({
    name: 'github.markPRReadyForReview',
    permission: 'workspace',
    share: 'not-shared',
    params: MarkPrReadyForReview,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.markPRReadyForReview',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.markRepoPRReadyForReview(
        params.repo,
        params.prNumber,
        params.prRepo ?? null
      )
    }
  }),
  defineMethod({
    name: 'github.markPRDraft',
    permission: 'workspace',
    share: 'not-shared',
    params: MarkPrDraft,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.markPRDraft',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.markRepoPRDraft(params.repo, params.prNumber, params.prRepo ?? null)
    }
  }),
  defineMethod({
    name: 'github.requestPRReviewers',
    permission: 'workspace',
    share: 'not-shared',
    params: RequestPrReviewers,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.requestPRReviewers',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.requestRepoPRReviewers(
        params.repo,
        params.prNumber,
        params.reviewers,
        params.prRepo ?? null
      )
    }
  }),
  defineMethod({
    name: 'github.removePRReviewers',
    permission: 'workspace',
    share: 'not-shared',
    params: RemovePrReviewers,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.removePRReviewers',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.removeRepoPRReviewers(
        params.repo,
        params.prNumber,
        params.reviewers,
        params.prRepo ?? null
      )
    }
  }),
  defineMethod({
    name: 'github.addPRReviewComment',
    permission: 'workspace',
    share: 'not-shared',
    params: PRReviewComment,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.addPRReviewComment',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.addRepoPRReviewComment(params.repo, {
        prNumber: params.prNumber,
        prRepo: params.prRepo ?? null,
        commitId: params.commitId,
        path: params.path,
        line: params.line,
        startLine: params.startLine,
        body: params.body
      })
    }
  }),
  defineMethod({
    name: 'github.addPRReviewCommentReply',
    permission: 'workspace',
    share: 'not-shared',
    params: PRReviewCommentReply,
    handler: async (params, ctx) => {
      await enforceGitHubPolicy(
        ctx,
        'write',
        'github.addPRReviewCommentReply',
        {
          repo: params.repo,
          prRepo: params.prRepo
        },
        params
      )
      return ctx.runtime.addRepoPRReviewCommentReply(params.repo, {
        prNumber: params.prNumber,
        commentId: params.commentId,
        body: params.body,
        threadId: params.threadId,
        path: params.path,
        line: params.line,
        prRepo: params.prRepo ?? null
      })
    }
  })
]
