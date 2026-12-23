// The work a bot is doing when it hands something to a permitted peer bot. The server puts what it sends
// under that work, and this computer keeps the same link for its own items.
import { botItemRef } from '../../../../shared/conversations/origin-chain-wire'
import type { CallingBotInput } from '../../../../shared/rpc-contract/bots-delegate-params'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { ConversationIdSchema } from '../../../../shared/conversations/chat-view'
import { sharedRunOfSession } from '../../../bots/shared-groups/shared-run-lineage'
import type { RpcContext } from '../core'
import { onlyOpenItemOfChat } from './orchestration/messaging/bot-request-sender-item'

/** The server refuses new work for a run that was stopped or failed. It is never sent again without it. */
export const PEER_CALL_PARENT_ENDED =
  'The request this belongs to was stopped or has failed, so nothing was handed on. Stop here.'

export type PeerCallParent = { runId?: string; itemUid?: string }

function callingSession(params: CallingBotInput, context: RpcContext): string | undefined {
  return (
    context.agentPrincipal?.sessionId ??
    (context.pairedDeviceId === undefined ? params.callerSessionId?.trim() : undefined)
  )
}

/** Never stops the call: what is sent without its parent is still sent. */
export async function peerCallParent(
  params: CallingBotInput,
  context: RpcContext,
  fromBotId: string
): Promise<PeerCallParent> {
  const sessionId = callingSession(params, context)
  if (!sessionId) {
    return {}
  }
  const { runtime } = context
  try {
    const db = runtime.getOrchestrationDb()
    const run = sharedRunOfSession(db, sessionId)
    if (!run) {
      const itemUid = await onlyOpenItemOfChat(runtime, db, fromBotId, sessionId)
      return itemUid ? { itemUid } : {}
    }
    // The server takes a parent run only from the bot that works on it.
    if (run.botId !== fromBotId) {
      return {}
    }
    const scope = {
      accountId: AccountIdSchema.parse(run.ownerAccountId),
      conversationId: ConversationIdSchema.parse(run.conversationId)
    }
    const item = await runtime.botItems.people.store(scope).get(run.runId)
    return { runId: run.runId, ...(item?.ownerBotId === fromBotId ? { itemUid: item.uid } : {}) }
  } catch (error) {
    console.warn('[bots] could not read what a hand-off is part of', error)
    return {}
  }
}

export function peerCallParentFields(parent: PeerCallParent): {
  parentRunId?: string
  parentItemRef?: string
} {
  const parentItemRef = parent.itemUid ? botItemRef(parent.itemUid) : undefined
  return {
    ...(parent.runId ? { parentRunId: parent.runId } : {}),
    ...(parentItemRef ? { parentItemRef } : {})
  }
}

/** Kept so the delegation's own items read as part of that work; it stands whether or not they do. */
export function recordPeerCallParent(
  context: RpcContext,
  delegationId: string,
  parent: PeerCallParent
): void {
  if (!parent.runId && !parent.itemUid) {
    return
  }
  try {
    context.runtime.getOrchestrationDb().recordSharedDelegationParent(delegationId, parent)
  } catch (error) {
    console.warn('[bots] could not record what a delegation is part of', error)
  }
}
