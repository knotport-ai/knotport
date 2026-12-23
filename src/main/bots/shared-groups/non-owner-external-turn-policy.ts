import { join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { BotRequestAsker } from '../../../shared/bots/bot-acts-for'
import type { AgentRunFrozenIdentity } from '../../../shared/conversations/agent-run-wire'
import { resolveTurnToolPolicy, type ResolvedTurnToolPolicy } from './non-owner-tool-policy'

/**
 * Builds a fail-closed Item 95 confinement policy for non-owner external connector (Slack/Linear/GitHub)
 * or Team-Shared Bot turns where no shared-group `AgentRunFrozenIdentity` wire object exists.
 */
export function resolveNonOwnerExternalTurnPolicy(input: {
  botId: string
  scopeId: string
  requesterId: string
  requesterName?: string
  actsFor: readonly BotRequestAsker[]
  sandboxRoot?: string
}): ResolvedTurnToolPolicy {
  const safeRequesterId =
    input.requesterId && input.requesterId !== 'owner' ? input.requesterId : 'external:non-owner'
  const defaultSandboxRoot = hasAppEnvironment()
    ? join(getAppEnvironment().getPath('userData'), 'shared-sandboxes')
    : undefined
  const frozenIdentity = {
    conversation_id: input.scopeId,
    trigger_message_id: 'external-turn',
    trigger_message_sequence: 0,
    bot_id: input.botId,
    owner_account_id: 'owner',
    requester_account_id: safeRequesterId,
    requester_display_name: input.requesterName ?? '',
    is_owner_request: false,
    is_requester_owner_contact: false,
    trigger_kind: 'mention' as const,
    joined_in: false
  } as unknown as AgentRunFrozenIdentity
  // A connector's scope is no Knotport conversation, so it acts in none and reaches no peer Bot.
  const {
    memberConversationId: _conversation,
    allowPeerBotCalls: _calls,
    ...base
  } = resolveTurnToolPolicy(frozenIdentity, {
    sandboxRoot: input.sandboxRoot ?? defaultSandboxRoot
  })
  return Object.freeze({
    ...base,
    actsFor: Object.freeze([...input.actsFor])
  })
}
