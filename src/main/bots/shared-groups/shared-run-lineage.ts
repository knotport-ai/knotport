// How work a shared run handed on is tied back to that run.
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import { botItemUidOfRef } from '../../../shared/conversations/origin-chain-wire'
import type { BotItemLineage } from '../../../shared/bots/bot-item-lineage'
import type { SharedRunLedger } from '../../runtime/orchestration/db/shared-bot-runs/shared-bot-run-store'
import { getActivePeopleOwnerTurn } from './people-owner-turn-context'

type RunOrigin = { runId: string; conversationId: string; triggerMessageId?: string | null }

export function sharedRunLineage(run: RunOrigin): BotItemLineage {
  return {
    parentRunId: run.runId,
    origin: {
      conversationId: run.conversationId,
      runId: run.runId,
      ...(run.triggerMessageId ? { messageId: run.triggerMessageId } : {})
    }
  }
}

type SessionRun = RunOrigin & { botId: string; ownerAccountId: string }

/** The shared run a hidden session is answering now, for the owner or for anyone else in the chat. */
export function sharedRunOfSession(
  ledger: Pick<SharedRunLedger, 'sharedBotRunInSession'>,
  sessionId: string | null | undefined
): SessionRun | null {
  if (!sessionId) {
    return null
  }
  const turn = getActivePeopleOwnerTurn(sessionId)
  return turn?.runId ? turn : ledger.sharedBotRunInSession(sessionId)
}

/** What a delegation one of this computer's bots sent is part of: by this computer's own record, else by
 *  what the server says of it, as for one sent from the owner's other computer. */
export function sentDelegationLineage(
  ledger: Pick<SharedRunLedger, 'sharedDelegationParent'> | null,
  delegation: Pick<DelegationSnapshot, 'delegation_id' | 'origin_chain'>
): BotItemLineage | null {
  const known = ledger?.sharedDelegationParent(delegation.delegation_id)
  const chain = delegation.origin_chain
  const parentItemId = known?.itemUid ?? botItemUidOfRef(chain?.parent_item_ref)
  const run = known?.run ? sharedRunLineage(known.run) : null
  const lineage: BotItemLineage = {
    ...(chain?.parent_run_id ? { parentRunId: chain.parent_run_id } : {}),
    ...run,
    ...(parentItemId ? { parentItemId } : {})
  }
  return Object.keys(lineage).length > 0 ? lineage : null
}
