// The one Bot Item a claimed run writes to, made at most once and only when the run needs it.
import { botItemUidOfRef } from '../../../shared/conversations/origin-chain-wire'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import { isDiscussionRun } from '../discussions/discussion-claimed-run'
import type { ResolvedTurnToolPolicy } from './non-owner-tool-policy'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'
import type {
  ActiveClaimedRunHandle,
  SharedConversationContextSnapshot,
  TurnItemState
} from './shared-group-bot-runner-types'

export function hasTrackedRunWork(claimed: ClaimedAgentRunSnapshot): boolean {
  // A report only tells the chat about work whose own item already exists, or is settled.
  if (claimed.frozen_identity.discussion_report) {
    return false
  }
  return Boolean(
    claimed.delegation_id ||
    claimed.negotiation_id ||
    claimed.frozen_identity.ucp_negotiation_id ||
    claimed.checkout_id ||
    claimed.frozen_identity.ucp_checkout_id
  )
}

/** A run claimed again after its host went away goes on with the Item it already had. */
export async function resumeInterruptedRunItem(args: {
  active: ActiveClaimedRunHandle
  claimed: ClaimedAgentRunSnapshot
  policy: ResolvedTurnToolPolicy
  projector: SharedGroupBotItemProjector | null
  sessionId: string
}): Promise<void> {
  const { active, claimed, policy, projector, sessionId } = args
  if (!projector || claimed.lease_attempts < 2 || isDiscussionRun(claimed)) {
    return
  }
  active.itemUid = await projector.resumeRunItem({
    runId: claimed.run_id,
    botId: claimed.bot_id,
    sessionId,
    scope: { accountId: policy.ownerAccountId, conversationId: claimed.conversation_id }
  })
}

export function createRunItemState(args: {
  active: ActiveClaimedRunHandle
  claimed: ClaimedAgentRunSnapshot
  context: SharedConversationContextSnapshot
  policy: ResolvedTurnToolPolicy
  projector: SharedGroupBotItemProjector | null
  sessionId: string
}): TurnItemState {
  const { active, claimed, context, policy, projector, sessionId } = args
  let pendingItemCreate: Promise<string | null> | null = null
  return {
    getItemUid: () => active.itemUid,
    ensureItemUid: () => {
      if (active.itemUid || !projector) {
        return Promise.resolve(active.itemUid ?? null)
      }
      pendingItemCreate ??= projector
        .startRunItem({
          botId: claimed.bot_id,
          sessionId,
          conversationId: claimed.conversation_id,
          conversationKind: context.kind,
          conversationTitle: context.title,
          triggerText: context.triggerText,
          policy,
          // A discussion's reports and turns about one message share a run id, not an Item.
          runId: isDiscussionRun(claimed) ? null : claimed.run_id,
          parentRunId: claimed.origin_chain?.parent_run_id,
          parentItemId: botItemUidOfRef(claimed.origin_chain?.parent_item_ref),
          originMessageId: claimed.trigger_message_id,
          delegationId: claimed.delegation_id,
          ucpNegotiationId: claimed.negotiation_id ?? claimed.frozen_identity.ucp_negotiation_id,
          ucpOrderId: claimed.checkout_id ?? claimed.frozen_identity.ucp_checkout_id
        })
        .then((uid) => {
          active.itemUid = uid
          return uid
        })
        .finally(() => {
          pendingItemCreate = null
        })
      return pendingItemCreate
    }
  }
}
