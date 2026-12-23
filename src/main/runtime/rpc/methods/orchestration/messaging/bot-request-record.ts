import { randomUUID } from 'node:crypto'
import { getActivePeopleOwnerTurn } from '../../../../../bots/shared-groups/people-owner-turn-context'
import { requestAskersOf } from '../../../../../bots/bot-request-askers-of'
import type { BotItemRecord } from '../../../../../bots/bot-items-schema'
import { botRequestChain, botRequestSendKey } from './bot-request-chain'
import type { SendBotRequestArgs } from './bot-request-send'
import type { prepareBotRequestAdmission } from './bot-request-admission'
import type { GroupPeerScope } from '../../../../../bots/bot-group-peer-requests'
import { matchesRunRecipient } from '../../../../orchestration/db/runs/run-coordinator-knotport-session'
// The record this host wrote beside a bot request when it admitted it.
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { BotRequestRecord } from '../../../../../bots/bot-request-view'
import type { Bot } from '../../../../../../shared/bot-types'
import type { PairedSender } from '../../../../../../shared/orchestration/mailbox/paired-sender-name'
import type { BotRequestActsFor } from '../../../../../bots/bot-request-asker'
import type { KnotportRuntimeService } from '../../../../knotport-runtime'
import { runtimeChatHost } from '../../../../../external-conversations/external-conversation-chat'
import type { ActingSender } from './bot-recipient'

/** The record this host wrote for a request; null for mail that isn't one. */
export function botRequestRecord(db: OrchestrationDb, messageId: string): BotRequestRecord | null {
  const request = db.getBotRequest(messageId)
  if (!request) {
    return null
  }
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only sendBotRequest writes this column, from a BotRequestRecord.
    return JSON.parse(request.record) as BotRequestRecord
  } catch {
    return null
  }
}

/** Whom a request acts for, and the event that started its chain, as this host recorded it; null
 *  when there is no readable record. Only a handoff passes on its place: a question's answer and
 *  status mail go back by mail, so no work they start owes that place a result. */
export function botRequestActsFor(
  db: OrchestrationDb,
  messageId: string
): BotRequestActsFor | null {
  const record = botRequestRecord(db, messageId)
  if (!record || !Array.isArray(record.askers)) {
    return null
  }
  return {
    askers: record.askers,
    ...(Array.isArray(record.askedBy) ? { askedBy: record.askedBy } : {}),
    ...(record.purpose === 'status' ? { wantsNothing: true as const } : {}),
    ...(record.origin ? { origin: record.origin } : {}),
    ...(record.originPlace && record.purpose === 'handoff'
      ? { originPlace: record.originPlace }
      : {})
  }
}

/** A chat's request sent while its conversation's turn ran: a thread ask passed on to another bot,
 *  whose answer finishes it there (conversation-ask-answer.ts reads it). A worker's is its own. */
export function askedInConversation(
  runtime: KnotportRuntimeService,
  acting: Pick<ActingSender, 'sessionId' | 'worker'>
): Pick<BotRequestRecord, 'askedInConversation'> {
  const { sessionId } = acting
  const asked =
    !acting.worker &&
    sessionId &&
    runtime.getExternalConversationSeam()?.conversationTurn(runtimeChatHost(runtime), sessionId)
  return asked ? { askedInConversation: sessionId } : {}
}

/** The first request from another chat that the sending turn answers, when that request wants an answer
 *  (not status): what this request brings back is passed on there, not left on this chat's card. A
 *  worker's send is its own. */
export function answersRequest(
  db: OrchestrationDb,
  acting: Pick<ActingSender, 'worker' | 'turn'>
): Pick<BotRequestRecord, 'answersRequest'> {
  if (acting.worker) {
    return {}
  }
  // A turn can take several requests at once; status mail among them wants no answer.
  const id = acting.turn.requestIds.find((requestId) => {
    const purpose = botRequestRecord(db, requestId)?.purpose
    return purpose !== undefined && purpose !== 'status'
  })
  return id ? { answersRequest: id } : {}
}

/** Who sent a request: this Knotport's own bot, or a sender on a paired computer (either side of the
 *  pairing). That bot is no bot of this Knotport's, so only its name is kept, beside its computer. */
export function botRequestSender(
  bot: Pick<Bot, 'id' | 'name'> | null,
  paired: PairedSender | undefined,
  targetId: string,
  route: boolean,
  namedOwner?: string
): Pick<BotRequestRecord, 'fromBotId' | 'fromBotName' | 'fromPairedComputer' | 'taskRouting'> {
  if (route && bot && bot.id !== targetId && namedOwner && namedOwner !== targetId) {
    throw new OrchestrationError('not_found', 'That task does not belong to the recipient.')
  }
  if (paired) {
    return { fromBotId: null, fromBotName: paired.botName, fromPairedComputer: paired.computer }
  }
  return {
    ...(route && bot && bot.id !== targetId ? { taskRouting: 'queued' as const } : {}),
    fromBotId: bot?.id ?? null,
    fromBotName: bot?.name ?? null
  }
}

/** Recheck reserved and queued Run mail even if the former coordinator is still live. */
export function botRequestsStillAddressed(
  db: OrchestrationDb,
  mailbox: string,
  sessionId: string,
  ids: readonly string[]
) {
  if (!mailbox.startsWith('run:')) {
    return true
  }
  const run = db.getRun(mailbox.slice(4))
  return ids.every((id) => {
    const binding = botRequestRecord(db, id)?.runRecipient
    return !binding || (binding.sessionId === sessionId && matchesRunRecipient(run, binding))
  })
}

export function buildBotRequestRecord(
  args: SendBotRequestArgs,
  { bot: target, purpose, effectiveCeiling }: ReturnType<typeof prepareBotRequestAdmission>,
  asked: Pick<BotRequestRecord, 'askedInConversation'>,
  landsIn: string | null,
  groupScope: GroupPeerScope | null,
  item: BotItemRecord | null,
  /** The sender's own item the request comes from, when its turn's request doesn't say. */
  senderItem: string | null = null
) {
  const { db, params, acting, receiving } = args
  const chain = botRequestChain(db, acting.sessionId, acting.turn)
  const runRecipient = !groupScope && !receiving.newChat ? receiving.runRecipient : undefined
  const route = !args.messageId && !groupScope
  const [source] = acting.turn.requestIds
  const parent =
    source && acting.turn.requestIds.length === 1 && !groupScope && !acting.worker
      ? botRequestRecord(db, source)
      : null
  const turnItem =
    parent?.routedItem && parent.toBotId === acting.bot?.id && !parent.group
      ? parent.routedItem
      : senderItem
  const turn = acting.worker ? null : getActivePeopleOwnerTurn(acting.sessionId)
  const senderRun = turn?.runId ? turn : null
  const record: BotRequestRecord = {
    ...(turnItem ? { senderItem: turnItem } : {}),
    ...(senderRun
      ? {
          senderRun: {
            runId: senderRun.runId,
            conversationId: senderRun.conversationId,
            ...(senderRun.triggerMessageId ? { messageId: senderRun.triggerMessageId } : {})
          }
        }
      : {}),
    ...(groupScope
      ? {
          group: {
            id: groupScope.group.id,
            rootRequestId: groupScope.rootRequestId,
            rootSequence: groupScope.rootSequence,
            sourceSessionId: groupScope.source.sessionId,
            targetSessionId: groupScope.target.sessionId
          }
        }
      : {}),
    ...(item ? { item: item.uid } : {}),
    ...botRequestSender(acting.bot, args.pairedSender, target.id, route, item?.ownerBotId),
    ...(acting.worker ? { fromWorker: true } : {}),
    ...(runRecipient ? { runRecipient } : {}),
    toBotId: target.id,
    toBotName: target.name,
    purpose,
    depth: chain.depth,
    askers: requestAskersOf(acting.turn),
    askedBy: acting.turn.askedBy,
    request: groupScope?.originalHumanInstruction ?? acting.turn.request,
    conversation: acting.conversation,
    ...(acting.triggeredBy ? { triggeredBy: acting.triggeredBy } : {}),
    ...(acting.turn.origin ? { origin: acting.turn.origin } : {}),
    ...(acting.turn.originPlace ? { originPlace: acting.turn.originPlace } : {}),
    ...asked,
    ...answersRequest(db, acting),
    ...(effectiveCeiling ? { callerCeiling: effectiveCeiling } : {})
  }
  // A worker's send is its own: another worker asking the same still gets an answer.
  const sendTurn = acting.worker ? `dispatch:${acting.worker}` : chain.turnKey
  const key = {
    rootKey: chain.rootKey ?? `send:${randomUUID()}`,
    // Identical text for different tasks in one chat is still two different requests.
    ...(sendTurn
      ? { sendKey: botRequestSendKey(sendTurn, target, landsIn, purpose, params, item?.uid) }
      : {}),
    toBotId: target.id,
    purpose
  }
  return { record, key, runRecipient }
}
