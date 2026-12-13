import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { normalizeGitHubPRMergeMethodSettings } from '../../../../shared/github/pull-requests/merge/pull-request-merge-methods'
import type { ParsedTaskQuery } from '../../../../shared/work-items/task-query'
import { ghExecFileAsync } from '../../../git/command-runner/hosted-cli/gh-exec-file'
import type { GitHubRepositoryIdentity as OwnerRepo } from '../../../../shared/github/repositories/repository-identity'
import { acquire, release } from '../../execution/github-operation-slots'
import type { GitHubRepoExecOptions } from '../../repositories/github-api-repository'
import { mapPullRequestWorkItem } from '../map/work-item'
import type { MainWorkItem } from '../map/work-item-field-coercion'
import { buildWorkItemListRequest } from './work-item-list-request'
import { WORK_ITEM_SEARCH_TIMEOUT_MS } from './work-item-search-batch'
import { searchWorkItemPage, usesGraphqlWorkItemSearch } from './work-item-search-page'

const PR_SEARCH_CACHE_TTL_MS = 15_000

const PR_NODE_SELECTION = `__typename ... on PullRequest {
  number title state url createdAt updatedAt isDraft headRefName baseRefName headRefOid
  headRepositoryOwner { login }
  author { __typename login avatarUrl ... on User { name } }
  labels(first: 100) { nodes { name } pageInfo { hasNextPage } }
  reviewRequests(first: 100) {
    nodes { requestedReviewer {
      __typename
      ... on User { login name avatarUrl }
      ... on Bot { login avatarUrl }
      ... on Team { slug name }
      ... on Mannequin { login avatarUrl }
    } }
    pageInfo { hasNextPage }
  }
  repository {
    viewerDefaultMergeMethod
    mergeCommitAllowed
    rebaseMergeAllowed
    squashMergeAllowed
    autoMergeAllowed
  }
}`
const actorSchema = lazyZodSchema(() =>
  z.object({
    __typename: z.string().optional(),
    login: z.string(),
    avatarUrl: z.string(),
    name: z.string().nullish()
  })
)
const prNodeSchema = lazyZodSchema(() =>
  z.object({
    __typename: z.literal('PullRequest'),
    number: z.number().int().positive(),
    title: z.string(),
    state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
    url: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    isDraft: z.boolean(),
    headRefName: z.string(),
    baseRefName: z.string(),
    headRefOid: z.string(),
    headRepositoryOwner: z.object({ login: z.string() }).nullable(),
    author: actorSchema.nullable(),
    labels: z.object({
      nodes: z.array(z.object({ name: z.string() })),
      pageInfo: z.object({ hasNextPage: z.literal(false) })
    }),
    reviewRequests: z.object({
      nodes: z.array(
        z
          .object({
            requestedReviewer: z
              .object({
                login: z.string().optional(),
                avatarUrl: z.string().optional(),
                name: z.string().nullish()
              })
              .nullable()
          })
          .nullable()
      ),
      pageInfo: z.object({ hasNextPage: z.literal(false) })
    }),
    repository: z
      .object({
        viewerDefaultMergeMethod: z.unknown().optional(),
        mergeCommitAllowed: z.boolean().optional(),
        rebaseMergeAllowed: z.boolean().optional(),
        squashMergeAllowed: z.boolean().optional(),
        autoMergeAllowed: z.boolean().optional()
      })
      .nullish()
  })
)

export async function listPullRequestWorkItemPage(args: {
  ownerRepo: OwnerRepo
  query: ParsedTaskQuery
  limit: number
  page: number
  options: GitHubRepoExecOptions
  noCache?: boolean
}): Promise<MainWorkItem[]> {
  const request = buildWorkItemListRequest({ kind: 'pr', ...args })
  const preferGraphql = args.limit <= 100 && usesGraphqlWorkItemSearch(args.ownerRepo, args.options)
  const options = preferGraphql
    ? { ...args.options, env: { ...(args.options.env ?? process.env) } }
    : args.options
  if (preferGraphql) {
    try {
      const nodes = await searchWorkItemPage({
        search: request.search,
        searchType: 'ISSUE_ADVANCED',
        nodeSelection: PR_NODE_SELECTION,
        limit: args.limit,
        page: args.page,
        options,
        noCache: args.noCache,
        cacheResults: true,
        cacheTtlMs: PR_SEARCH_CACHE_TTL_MS
      })
      return z
        .array(prNodeSchema)
        .parse(nodes)
        .map((node) => {
          const mapped = mapPullRequestWorkItem(
            {
              ...node,
              author:
                node.author?.__typename === 'Bot'
                  ? { ...node.author, login: `app/${node.author.login}` }
                  : node.author,
              labels: node.labels.nodes,
              reviewRequests: node.reviewRequests.nodes
            },
            args.ownerRepo
          )
          const repoMeta = node.repository
          if (!repoMeta) {
            return mapped
          }
          const mergeMethodSettings = normalizeGitHubPRMergeMethodSettings({
            defaultMethod: repoMeta.viewerDefaultMergeMethod,
            mergeCommitAllowed: repoMeta.mergeCommitAllowed === true,
            rebaseMergeAllowed: repoMeta.rebaseMergeAllowed === true,
            squashMergeAllowed: repoMeta.squashMergeAllowed === true
          })
          return {
            ...mapped,
            ...(typeof repoMeta.autoMergeAllowed === 'boolean'
              ? { autoMergeAllowed: repoMeta.autoMergeAllowed }
              : {}),
            ...(mergeMethodSettings ? { mergeMethodSettings } : {})
          }
        })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw error
      }
    }
  }
  await acquire(options.signal)
  try {
    const { stdout } = await ghExecFileAsync(request.args, {
      ...options,
      timeout: options.timeout ?? WORK_ITEM_SEARCH_TIMEOUT_MS
    })
    return z
      .array(z.record(z.string(), z.unknown()))
      .parse(JSON.parse(stdout))
      .slice(request.offset, request.offset + args.limit)
      .map((item) => mapPullRequestWorkItem(item, args.ownerRepo))
  } finally {
    release()
  }
}
