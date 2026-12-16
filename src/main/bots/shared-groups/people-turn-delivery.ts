import {
  botGroupTurnChainOperations,
  botGroupTurnOperation
} from '../../../shared/bots/bot-group-journal'
import type { ConversationChat } from '../../external-conversations/external-conversation-chat'
import { matchingPeopleOwnerRun, type ActivePeopleOwnerTurn } from './people-owner-turn-context'

export async function peopleTurnIntent(chat: ConversationChat, claim: ActivePeopleOwnerTurn) {
  if (!claim.triggerMessageId || !claim.runId) {
    return {}
  }
  const work = await chat.currentWork(claim.sessionId)
  const turn = work?.activeTurn()
  if (!work || !turn) {
    return {}
  }
  const { snapshot } = await (
    await chat.journalReads(claim.sessionId)
  ).operationWindow({ itemIds: [turn.item.itemId], withoutToolOutput: true })
  const operation = botGroupTurnOperation(snapshot, turn.item.itemId)
  if (
    !operation ||
    snapshot.cursor.epoch !== work.cursor.epoch ||
    !matchingPeopleOwnerRun(claim, operation)
  ) {
    return {}
  }
  return { botTurnEpoch: work.cursor.epoch, steerIntoTurnItemId: turn.item.itemId }
}

/** A listener stays subscribed through other runs. Earlier accepted inputs settle quietly. */
export async function peopleCompletion(
  chat: ConversationChat,
  sessionId: string,
  turnItemId: string,
  operationId: string,
  epoch?: string
) {
  const { snapshot } = await (
    await chat.journalReads(sessionId)
  ).operationWindow({ itemIds: [turnItemId], withoutToolOutput: true })
  if (epoch && epoch !== snapshot.cursor.epoch) {
    return 'unrelated'
  }
  if (botGroupTurnOperation(snapshot, turnItemId) === operationId) {
    return 'reply'
  }
  return botGroupTurnChainOperations(snapshot, turnItemId).includes(operationId)
    ? 'quiet'
    : 'unrelated'
}
