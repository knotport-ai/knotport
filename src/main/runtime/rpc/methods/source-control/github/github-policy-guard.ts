import type { ContextOperation } from '../../../../../../shared/context-adapters/types'
import { botOfCaller, BOT_TOKEN_UNAUTHORIZED } from '../../../../../bots/bot-of-caller'
import {
  enforceLiveConnectorPermission,
  LiveConnectorPolicyError,
  parseGitHubTargetRepo
} from '../../../../../context-adapters/live-connector-policy-gate'
import { sessionCallerOf } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { InvalidArgumentError, type RpcContext } from '../../../core'

export type GitHubRepoRef =
  | string
  | { owner: string; repo: string; host?: string }
  | null
  | undefined

export type GitHubPolicyRepoTarget = {
  repo?: string | null
  ownerRepo?: GitHubRepoRef
  prRepo?: GitHubRepoRef
}

function repoRefToSlug(ref: GitHubRepoRef): string | null {
  if (!ref) {
    return null
  }
  if (typeof ref === 'string') {
    return parseGitHubTargetRepo(ref)
  }
  return parseGitHubTargetRepo(`${ref.owner}/${ref.repo}`)
}

/**
 * Enforces the 4-pill GitHub connector policy (including `allowedRepos` and forced approval for PR
 * merges) for Bot/agent callers. `actionKind` is the calling method's own name and `params` its own
 * params, which an approval runs again; null for a write that can't be repeated.
 */
export async function enforceGitHubPolicy(
  ...[context, operation, actionKind, repoTarget, params]:
    | [RpcContext, Extract<ContextOperation, 'read'>, string, GitHubPolicyRepoTarget]
    | [
        RpcContext,
        Extract<ContextOperation, 'write'>,
        string,
        GitHubPolicyRepoTarget,
        Record<string, unknown> | null
      ]
): Promise<void> {
  if (context.agentBrokerChannel === true && !context.agentPrincipal) {
    throw new InvalidArgumentError(BOT_TOKEN_UNAUTHORIZED)
  }

  const resolvedSessionId =
    context.agentPrincipal?.sessionId ?? sessionCallerOf(context.orchestrationCaller)?.sessionId
  const bot =
    context.agentPrincipal !== undefined
      ? { id: context.agentPrincipal.botId }
      : resolvedSessionId && context.runtime.bots && context.runtime.lookAround
        ? botOfCaller(context.runtime, resolvedSessionId, context.pairedDeviceId)
        : null

  if (!bot) {
    return
  }

  let targetRepo =
    repoRefToSlug(repoTarget.ownerRepo) ??
    repoRefToSlug(repoTarget.prRepo) ??
    parseGitHubTargetRepo(repoTarget.repo)

  if (!targetRepo && repoTarget.repo && typeof context.runtime.getRepoSlug === 'function') {
    try {
      const slug = await context.runtime.getRepoSlug(repoTarget.repo)
      targetRepo = parseGitHubTargetRepo(typeof slug === 'string' ? slug : null)
    } catch {
      // Leave targetRepo null so allowlist enforcement fails closed on writes.
    }
  }

  try {
    enforceLiveConnectorPermission({
      botId: bot.id,
      connector: 'github',
      operation,
      actionKind,
      targetRepo,
      actsFor: context.agentPrincipal?.actsFor ?? 'owner',
      tainted: context.agentPrincipal?.tainted === true,
      ...(resolvedSessionId ? { originSessionId: resolvedSessionId } : {}),
      ...(params ? { payload: params, replay: { method: actionKind, params } } : {})
    })
  } catch (error) {
    if (error instanceof LiveConnectorPolicyError) {
      throw new InvalidArgumentError(error.message)
    }
    throw error
  }
}
