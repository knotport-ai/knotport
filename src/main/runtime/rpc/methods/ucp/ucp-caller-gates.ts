// Who may publish to Knotport Network, at which visibility, and who decides an order.
import {
  ArtifactSharingDisabledError,
  isArtifactSharingEnabled
} from '../../../../../shared/artifacts/artifact-sharing-gate'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import type { VisibilityLevel } from '../../../../../shared/ucp/ucp-wire'
import { botOfCaller, BOT_TOKEN_UNAUTHORIZED } from '../../../../bots/bot-of-caller'
import {
  enforceLiveConnectorPermission,
  LiveConnectorPolicyError
} from '../../../../context-adapters/live-connector-policy-gate'
import { isTeamFeatureBlocked } from '../../../../knotport-profiles/cloud-auth/active-team-capabilities'
import { sessionCallerOf } from '../../../orchestration/addressing/orchestration-caller-identity'
import { isAgentRpcCaller } from '../../callers/rpc-caller-identity'
import { InvalidArgumentError, type RpcContext } from '../../core'
import { ownerOrOwnPhoneOnly } from '../bots-caller-gates'

export const CHECKOUT_DECISION_OWNER_ONLY =
  'Only the owner approves or declines a Knotport Network order, in the Knotport window or on their own phone.'

export const NETWORK_SHARING_TEAM_BLOCKED =
  'Sharing to Knotport Network is turned off by your team. You can still make a resource private or unpublish it.'

/** A bot, worker, plugin, hub client or shell: anything an agent can drive rather than the owner's hand. */
export function actsForAgent(context: RpcContext): boolean {
  return (
    isAgentRpcCaller(context.caller) ||
    context.agentPrincipal !== undefined ||
    context.agentBrokerChannel === true ||
    context.plugin !== undefined ||
    context.caller?.kind === 'mcp-hub' ||
    context.caller?.kind === 'approved-write' ||
    Boolean(sessionCallerOf(context.orchestrationCaller))
  )
}

export const NETWORK_GRANT_DECISION_OWNER_ONLY =
  'Only the owner approves terms, changes how requests are governed or resumes a grant, in the Knotport window or on their own phone.'

/** Approving an order spends the owner's word, so only the owner's window or own phone may press it. */
export function assertOwnerCheckoutDecisionCaller(
  context: RpcContext,
  message: string = CHECKOUT_DECISION_OWNER_ONLY
): void {
  ownerOrOwnPhoneOnly(context, message)
  const kind = context.caller?.kind
  const ownerSurface = kind === 'desktop' || kind === 'paired-device'
  if (actsForAgent(context) || !ownerSurface) {
    throw new InvalidArgumentError(message)
  }
}

/** The owner's own hand in any surface (window, phone or their terminal), never an agent's. */
export function assertOwnerHandCaller(context: RpcContext, message: string): void {
  ownerOrOwnPhoneOnly(context, message)
  if (actsForAgent(context)) {
    throw new InvalidArgumentError(message)
  }
}

export function isNetworkSharingTeamBlocked(): boolean {
  return isTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.artifactSharing)
}

function deviceAllowsPublicSharing(context: RpcContext): boolean {
  try {
    return isArtifactSharingEnabled(context.runtime.requireStore().getSettings())
  } catch {
    // No settings store: fail closed, as the artifact gate does.
    return false
  }
}

/**
 * The team's `artifactSharing` switch covers Network resources as it covers artifacts and skills:
 * while it is off only `private` remains. An agent (bot, terminal agent or CLI) also needs the
 * device's "Allow publishing public artifact links" switch to make anything publicly discoverable;
 * the owner choosing Public in the window is that decision already.
 */
export function enforceNetworkSharingPolicy(
  context: RpcContext,
  visibility: VisibilityLevel | undefined
): void {
  if (visibility !== undefined && visibility !== 'private' && isNetworkSharingTeamBlocked()) {
    throw new InvalidArgumentError(NETWORK_SHARING_TEAM_BLOCKED)
  }
  if (
    visibility === 'public_discoverable' &&
    actsForAgent(context) &&
    !deviceAllowsPublicSharing(context)
  ) {
    throw new ArtifactSharingDisabledError()
  }
}

/** A bot's write goes through its `network` connector grant (ask on write by default). */
export function enforceNetworkPublishPolicy(
  context: RpcContext,
  actionKind: string,
  params: Record<string, unknown>
): void {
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
  try {
    enforceLiveConnectorPermission({
      botId: bot.id,
      connector: 'network',
      operation: 'write',
      actionKind,
      actsFor: context.agentPrincipal?.actsFor ?? 'owner',
      tainted: context.agentPrincipal?.tainted === true,
      ...(resolvedSessionId ? { originSessionId: resolvedSessionId } : {}),
      payload: params,
      replay: { method: actionKind, params }
    })
  } catch (error) {
    if (error instanceof LiveConnectorPolicyError) {
      throw new InvalidArgumentError(error.message)
    }
    throw error
  }
}
