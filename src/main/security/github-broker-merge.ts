import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { z } from 'zod'
import type { WriteApprovalRequest } from '../../shared/context-adapters/types'
import {
  GITHUB_BROKER_MERGE_ACTION,
  githubBrokerRepository
} from '../../shared/security/github-broker-contract'
import {
  enforceLiveConnectorPermission,
  LiveConnectorPolicyError
} from '../context-adapters/live-connector-policy-gate'
import type { ContextWriteResult } from '../context-adapters/context-adapter'
import { resolveGhAccountToken } from '../github/accounts/gh-account-token'
import type { GitHubBrokerPrincipal } from './github-broker-auth'
import {
  rememberGithubMergeIdentity,
  reuseGithubMergeIdentity
} from './github-broker-approved-identity'
import { githubBrokerActiveCredential } from './github-broker-credentials'
import { refuse } from './github-broker-error'
import { GITHUB_BROKER_API_ORIGIN, requestGithubBrokerApi } from './github-broker-http2'
import { GITHUB_BROKER_HEAD_SHA, type GithubMergePlan } from './github-broker-merge-plan'

const account = lazyZodSchema(() => z.string().regex(/^[a-z\d][a-z\d-]{0,38}$/i))
const mergePayload = lazyZodSchema(() =>
  z.object({
    repo: z.string().refine((slug) => githubBrokerRepository(slug) !== null),
    account,
    pullNumber: z.number().int().positive(),
    head: z.string().regex(GITHUB_BROKER_HEAD_SHA),
    method: z.enum(['merge', 'squash', 'rebase']),
    title: z.string().max(1024).optional(),
    message: z.string().max(16_384).optional()
  })
)

export function requestGithubBrokerMerge(
  principal: GitHubBrokerPrincipal,
  plan: GithubMergePlan,
  login: unknown,
  pullNumber: unknown,
  head: unknown,
  proof?: { workspaceToken: string; credential: string }
): never {
  const data = mergePayload.safeParse({
    repo: principal.github.repository,
    account: login,
    pullNumber,
    head,
    method: plan.method,
    title: plan.title,
    message: plan.message
  })
  if (!data.success || (plan.expectedHead && plan.expectedHead !== data.data.head)) {
    refuse('The GitHub merge did not match the requested pull request head')
  }
  try {
    enforceLiveConnectorPermission({
      botId: principal.botId,
      connector: 'github',
      operation: 'write',
      actionKind: GITHUB_BROKER_MERGE_ACTION,
      targetRepo: data.data.repo,
      accountId: data.data.account,
      actsFor: 'owner',
      originSessionId: principal.sessionId,
      summary: `Merge ${data.data.repo}#${data.data.pullNumber} at ${data.data.head} using ${plan.method}`,
      payload: data.data
    })
  } catch (error) {
    if (error instanceof LiveConnectorPolicyError) {
      if (proof && error.approvalRequest) {
        rememberGithubMergeIdentity(error.approvalRequest, proof.workspaceToken, proof.credential)
      }
      refuse(error.message)
    }
    throw error
  }
  return refuse('The GitHub merge requires owner approval')
}

export async function executeApprovedGithubBrokerMerge(
  approval: WriteApprovalRequest,
  services = {
    load: resolveGhAccountToken,
    active: githubBrokerActiveCredential,
    request: requestGithubBrokerApi
  }
): Promise<ContextWriteResult> {
  const data = mergePayload.parse(approval.payload)
  if (
    approval.connectorId !== 'github' ||
    approval.action !== GITHUB_BROKER_MERGE_ACTION ||
    approval.accountId !== data.account ||
    approval.status !== 'approved'
  ) {
    throw new Error('Invalid GitHub broker merge approval')
  }
  const existing = await reuseGithubMergeIdentity(approval, data.repo)
  const token =
    existing ??
    (await services.load({ host: 'github.com', user: data.account }).catch(services.active))
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Knotport'
  }
  const signal = AbortSignal.timeout(15_000)
  if (!existing) {
    const identity = await services.request(`${GITHUB_BROKER_API_ORIGIN}/user`, { headers, signal })
    if (!identity.ok) {
      await identity.body?.cancel().catch(() => {})
      throw new Error('The GitHub account for this approved merge is unavailable')
    }
    const user = z.object({ login: account }).parse(await identity.json())
    if (user.login.toLowerCase() !== data.account.toLowerCase()) {
      throw new Error('The GitHub account for this approved merge has changed')
    }
  }
  const path = `/repos/${data.repo}/pulls/${data.pullNumber}`
  const response = await services.request(`${GITHUB_BROKER_API_ORIGIN}${path}/merge`, {
    method: 'PUT',
    headers,
    signal,
    body: JSON.stringify({
      sha: data.head,
      merge_method: data.method,
      commit_title: data.title,
      commit_message: data.message
    })
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`GitHub refused the approved merge with HTTP ${response.status}`)
  }
  const result = z
    .object({ merged: z.literal(true), sha: z.string().regex(GITHUB_BROKER_HEAD_SHA) })
    .parse(await response.json())
  return {
    ok: true,
    itemId: `github:${data.account}:pull:${data.repo}:${data.pullNumber}`,
    sourceUrl: `https://github.com/${data.repo}/pull/${data.pullNumber}`,
    data: { mergeSha: result.sha }
  }
}
