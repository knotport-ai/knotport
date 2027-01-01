import { runningTurnItemId } from '../../../../../../bots/bot-running-turn'
import type { RpcContext } from '../../../../core'
import { sessionCallerOf } from '../../../../../orchestration/addressing/orchestration-caller-identity'
import { recordWorkerRequestTurn } from '../../../../../orchestration/db/bot-requests/owner-worker-reports'
import { noteOwnersBotUsedWorker } from '../../../bots-items-worker-origin'

/** What a start by a bot's chat with its owner leaves behind for that owner, from how the start went. Made
 *  before it, while the turn that asks for it surely runs. Nothing here ever fails a start. */
export function ownersWorkerStartNotes(ctx: RpcContext): {
  /** Workers of one turn answer one request, so its owner may hear of them together. */
  ofRequest: (outcome: unknown) => void
  /** Also owes the owner the card about their bot's first worker. */
  ofNewWorker: (outcome: unknown) => void
} {
  const turn = askingTurn(ctx)
  const ofRequest = (outcome: unknown): void => {
    if (
      !turn ||
      !outcome ||
      typeof outcome !== 'object' ||
      !('dispatchId' in outcome) ||
      typeof outcome.dispatchId !== 'string'
    ) {
      return
    }
    try {
      recordWorkerRequestTurn(ctx.runtime.getOrchestrationDb(), outcome.dispatchId, turn)
    } catch (error) {
      console.warn('[bots] the turn that asked for a worker could not be noted', error)
    }
  }
  return {
    ofRequest,
    ofNewWorker: (outcome) => {
      ofRequest(outcome)
      noteOwnersBotUsedWorker(outcome, ctx)
    }
  }
}

/** The running turn of the bot's chat that asks; null for any other caller, whose reports no one tracks. */
function askingTurn(ctx: RpcContext): string | null {
  const session = sessionCallerOf(ctx.orchestrationCaller)
  if (!session?.sessionId || session.terminalHandle) {
    return null
  }
  try {
    return ctx.runtime.botSessions.ownerOnlyChat(session.sessionId)
      ? runningTurnItemId(session.sessionId)
      : null
  } catch (error) {
    console.warn('[bots] the turn that asks for a worker could not be read', error)
    return null
  }
}
