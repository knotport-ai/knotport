// What a claimed run is asked to do, once the owner's signature on it holds.
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import { signedRequestPayload } from './delegated-request'
import type { ResolvedTurnToolPolicy } from './non-owner-tool-policy'
import type {
  SharedConversationContextSnapshot,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'
import { requestBurst } from './trigger-burst-run'
import {
  desktopOwnerCommandVerifier,
  OwnerCommandVerificationError
} from '../../security/owner-command-verifier'

export function readVerifiedRequest(args: {
  claimed: ClaimedAgentRunSnapshot
  deps: SharedGroupBotRunnerDeps
  policy: ResolvedTurnToolPolicy
  triggerContext: SharedConversationContextSnapshot
}): {
  context: SharedConversationContextSnapshot
  triggerBurst: SharedConversationContextSnapshot['triggerBurst']
} {
  const { claimed, deps, policy, triggerContext } = args
  // Independently verify Tailnet-Lock Ed25519 owner command signature locally on desktop
  // whenever present (or always for owner runs when strict mode is enabled).
  const verifier = deps.ownerCommandVerifier ?? desktopOwnerCommandVerifier
  const requireSignedOwnerRuns =
    typeof deps.requireSignedOwnerRuns === 'function'
      ? deps.requireSignedOwnerRuns()
      : deps.requireSignedOwnerRuns
  const signedPayload = signedRequestPayload(
    triggerContext.triggerText,
    triggerContext.delegatedRequest
  )
  const verification = verifier.verifyClaimedAgentRun(claimed, signedPayload, {
    ...(requireSignedOwnerRuns !== undefined ? { requireSignedOwnerRuns } : {}),
    ...(deps.now ? { nowUnixSecs: Math.floor(deps.now() / 1000) } : {})
  })
  if (!verification.ok) {
    console.warn('[security:owner-command-sig] Rejected claimed agent run', {
      runId: claimed.run_id,
      botId: claimed.bot_id,
      conversationId: claimed.conversation_id,
      code: verification.code,
      reason: verification.message
    })
    throw new OwnerCommandVerificationError(verification.code, verification.message)
  }
  const triggerBurst = requestBurst(claimed, triggerContext, {
    mustBeSigned: Boolean(requireSignedOwnerRuns) && policy.isOwnerRequest
  })
  const context = triggerBurst
    ? { ...triggerContext, triggerText: triggerBurst.text }
    : triggerContext
  return { context, triggerBurst }
}
