// Who may say whether a bot hands its longer work to workers: its owner, in Knotport, on their phone or in
// their own shell; and the bot itself, only while its owner is the one asking it to.
import { BOT_CODE_WORK_REFUSAL } from '../../../../shared/bots/bot-code-work'
import { turnActsForOwner } from '../../../bots/bot-request-asker'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { InvalidArgumentError, type RpcContext } from '../core'
import { readBotWriteTurn } from './bot-write-turn'
import { ownerOrOwnPhoneOnly } from './bots-caller-gates'
import { botOfVerifiedCaller, verifiedCaller } from './bots-verified-caller'

const refuse = (): never => {
  throw new InvalidArgumentError(BOT_CODE_WORK_REFUSAL)
}

/** `botId` absent: the computer's default, for every bot without its own answer. */
export async function assertMayChangeCodeWork(context: RpcContext, botId?: string): Promise<void> {
  if (!isAgentRpcCaller(context.caller)) {
    ownerOrOwnPhoneOnly(context, BOT_CODE_WORK_REFUSAL)
    return
  }
  if (context.caller?.kind === 'paired-device') {
    refuse()
  }
  const caller = verifiedCaller(context, context.orchestrationCompatibilityEvidence?.agentSessionId)
  const { sessionId, trusted } = caller
  // The owner's own shell belongs to no chat.
  if (!sessionId && trusted) {
    return
  }
  const write = await readBotWriteTurn(context.runtime, sessionId, context.pairedDeviceId)
  if (
    !write ||
    !trusted ||
    write.inConversation ||
    write.turn.automationRun === true ||
    // A report woke it, so no one asked for this now.
    write.turn.readBack === true ||
    !turnActsForOwner(write.turn) ||
    (botId !== undefined && botId !== botOfVerifiedCaller(context, caller)?.id)
  ) {
    refuse()
  }
}
