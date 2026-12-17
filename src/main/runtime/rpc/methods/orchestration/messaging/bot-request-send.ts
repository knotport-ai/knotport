/** Stores mail to a bot with Knotport's record of the request beside it, after the checks pass. */

import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import { botGroupRoomOfSession, runtimeBotGroups } from '../../../../../bots/bot-group-runtime'
import {
  getActivePeopleOwnerTurn,
  isKnownPeopleBotSession
} from '../../../../../bots/shared-groups/people-owner-turn-context'
import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import { runtimeBotChats } from '../../../../../bots/bot-chat-session'
import {
  failureHeldChat,
  heldChatSentNext,
  type HeldChat
} from '../../../../../bots/bot-held-chat-request'
import { admitInNewChat, sessionAddress } from './bot-request-conversation'
import { ownerChatCard } from './bot-request-owner-card'
import { botRequestPayload, type BotRequestRecord } from '../../../../../bots/bot-request-view'
import { requestAskersOf } from '../../../../../bots/bot-request-askers-of'
import type { BotRequestAdmission } from '../../../../orchestration/db/bot-requests/bot-request-store'
import { checkBotRequestAdmission, resolveSenderPrivilegeCeiling } from './bot-request-ceiling'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import { generateId } from '../../../../orchestration/db/generated-id'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { RunRow } from '../../../../orchestration/db/orchestration-records'
import type { RpcContext } from '../../../core'
import type { KnotportRuntimeService } from '../../../../knotport-runtime'
import type { SendParams } from './send-params'
import {
  botAddressReach,
  readActingSender,
  receivingBot,
  type ActingMail,
  type ActingSender,
  type ReceivingBot
} from './bot-recipient'
import { exposeMessage } from './mailbox-message-receipt'
import { resolveItem } from '../../bots-items-write-support'
import { recordReceiptForPostCommitNudge } from './mutation-replay-nudge'
import { botRequestChain, botRequestSendKey } from './bot-request-chain'
import {
  answersRequest,
  askedInConversation,
  botRequestRecord,
  botRequestSender
} from './bot-request-record'
import type { PairedSender } from '../../../../../../shared/orchestration/mailbox/paired-sender-name'
import { resolveBareOrchestrationRecipient } from './recipient-routing'
import { sessionCallerOf } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { handoffMailbox } from '../../../../orchestration/dock/worker-dock-delegations'
import { statusNoteInstead } from './bot-status-note'
import { projectBotMail } from './bot-request-task'
import { groupRequestChat } from './bot-group-request-chat'

type SendParamsInput = Pick<
  z.infer<typeof SendParams>,
  'subject' | 'body' | 'type' | 'priority' | 'threadId' | 'item'
>

/** Mail that reaches a bot, by any address, is held to who the sending turn is for; null for other mail. */
export async function sendToBot(
  context: RpcContext,
  mail: ActingMail & {
    params: SendParamsInput
    from: string
    to: string
    routing: { run: RunRow | undefined }
    /** `--chat new`: the request opens a new chat on the receiving bot. */
    newChat?: boolean
    /** Chosen by the sender (an item made for another bot), so it can find the mail it sent. */
    messageId?: string
    /** The recipient isn't woken until the caller runs `nudge`: an item it names is made first. */
    holdNudge?: boolean
  } & Pick<
      SendBotRequestArgs,
      | 'senderSnapshot'
      | 'pairedSender'
      | 'images'
      | 'onAdmitted'
      | 'chatPicked'
      | 'listeningModel'
      | 'afterReceipt'
    >
): Promise<{ receipt: unknown; nudge: () => void } | null> {
  const { runtime } = context
  const db = runtime.getOrchestrationDb()
  const callerSessionId = sessionCallerOf(context.orchestrationCaller)?.sessionId
  const reach = botAddressReach(runtime, db, mail.to, mail.sender)
  const found = await receivingBot(runtime, reach, mail.to)
  if (!found) {
    return null
  }
  const receiving = mail.newChat ? { ...found, newChat: true } : found
  if (mail.to.includes('bot-group-member-') && !isBotGroupMemberSession(callerSessionId)) {
    throw new Error(
      'Group bot sessions accept peer requests only from current members of their own group.'
    )
  }
  const acting = await readActingSender(runtime, db, callerSessionId, mail, receiving)
  if (!acting) {
    return null
  }
  const note = await statusNoteInstead(context, mail, acting, receiving)
  if (note) {
    return note
  }
  const delivery: { id?: string; nudge?: () => void } = {}
  const receipt = await sendBotRequest({
    delivery,
    runtime,
    db,
    ...mail,
    receiving,
    acting,
    senderRunId: mail.routing.run?.id,
    senderPaneKey: mail.sender.paneKey ?? undefined,
    recordMutationReceipt: context.recordMutationReceipt
  })
  if (delivery.id) {
    await projectBotMail(runtime, db, delivery.id)
  }
  const nudge = () => {
    delivery.nudge?.()
    delivery.nudge = undefined
  }
  if (!mail.holdNudge) {
    nudge()
  }
  return { receipt, nudge }
}

type SendBotRequestArgs = ActingMail & {
  listeningModel?: string | null
  afterReceipt?: (write: () => void) => void
  delivery: { id?: string; nudge?: () => void }
  runtime: KnotportRuntimeService
  db: OrchestrationDb
  params: SendParamsInput
  from: string
  to: string
  receiving: ReceivingBot
  acting: ActingSender
  senderRunId: string | undefined
  senderPaneKey: string | undefined
  recordMutationReceipt: ((receipt: unknown) => void) | undefined
  messageId?: string
  /** Who sent it as the card shows them, for a sender this Knotport has no record of (another computer's). */
  senderSnapshot?: string
  /** Its sender is an agent on a computer paired with this one, either side of the pairing. */
  pairedSender?: PairedSender
  /** Store images claimed for the receiving chat (`send --item --file`). */
  images?: readonly string[]
  /** Commits with the request's admission, before anyone is woken for it. */
  onAdmitted?: () => void
  /** Knotport picked the addressed chat (`--item`'s, a maker comment's); the sender didn't name it. */
  chatPicked?: boolean
}

/** Every refusal, from the first check to a blocked admission, leaves the owner's card. */
async function sendBotRequest(args: SendBotRequestArgs): Promise<unknown> {
  const { acting, receiving, params, listeningModel } = args
  const asked = askedInConversation(args.runtime, acting)
  const card = ownerChatCard(acting, receiving, params, asked, listeningModel !== undefined)
  try {
    return await admitBotRequestMail(args, card, asked)
  } catch (error) {
    card.refused(error)
    throw error
  }
}

async function admitBotRequestMail(
  args: SendBotRequestArgs,
  card: ReturnType<typeof ownerChatCard>,
  asked: Pick<BotRequestRecord, 'askedInConversation'>
): Promise<unknown> {
  const { runtime, db, params, receiving, acting, teammate } = args
  const chain = botRequestChain(db, acting.sessionId, acting.turn)
  const callerCeiling = resolveSenderPrivilegeCeiling(runtime, acting)
  /** Checked now and again just before storing, after every wait, against the bot as it is then. */
  const check = () =>
    checkBotRequestAdmission({ runtime, receiving, acting, type: params.type, callerCeiling })
  const { bot: target, purpose, effectiveCeiling } = check()
  const inLocalBotGroup =
    acting.sessionId !== null && botGroupRoomOfSession(runtime, acting.sessionId) !== null
  const activePeopleOwner =
    !inLocalBotGroup && acting.sessionId !== null
      ? getActivePeopleOwnerTurn(acting.sessionId)
      : null
  if (
    !inLocalBotGroup &&
    acting.sessionId !== null &&
    (activePeopleOwner !== null ||
      isKnownPeopleBotSession(acting.sessionId) ||
      acting.sessionId.includes('-confined-'))
  ) {
    if (
      !activePeopleOwner ||
      !acting.bot ||
      acting.bot.id !== activePeopleOwner.botId ||
      target.remoteBot ||
      target.shareViewer
    ) {
      throw new OrchestrationError(
        'permission_denied',
        "Only the bot's verified owner can hand off work or continue in Home Chat from a People chat or group via a direct @mention. Ask the owner to @mention the bot directly or open its Home Chat."
      )
    }
  }
  const groupScope =
    inLocalBotGroup ||
    (acting.sessionId !== null && !activePeopleOwner && isBotGroupMemberSession(acting.sessionId))
      ? await runtimeBotGroups(runtime).peerScope(acting.sessionId!, target.id, acting.turn)
      : null
  const landsIn = groupRequestChat(groupScope, args, target.name)
  // Kept by uid: an item's number reads as a different item on a paired computer.
  const item = params.item ? await resolveItem(runtime.botItems.store(), params.item) : null
  const route = !args.messageId && !groupScope
  const [source] = acting.turn.requestIds
  const parent =
    source && acting.turn.requestIds.length === 1 && !groupScope && !acting.worker
      ? botRequestRecord(db, source)
      : null
  const record: BotRequestRecord = {
    ...(parent?.routedItem && parent.toBotId === acting.bot?.id && !parent.group
      ? { senderItem: parent.routedItem }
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
  const blockedReceipt = (
    blocked: Exclude<BotRequestAdmission, { kind: 'sent' }>
  ): { sent: false; receipt: unknown } => {
    const earlier = db.getMessageById(blocked.messageId)
    args.delivery.id = earlier?.id
    return {
      sent: false,
      receipt: {
        ...(earlier ? { message: exposeMessage(earlier) } : {}),
        duplicate: true,
        next: `${target.name} already has this request, so no second message was sent.`
      }
    }
  }
  const messageId = args.messageId ?? generateId('msg')
  // Checked before a conversation is made for it; the store checks again as it stores.
  const blocked = db.botRequestBlocked(key)
  if (blocked) {
    return blockedReceipt(blocked).receipt
  }
  // The whole payload is Knotport's, so the receiving bot never reads the sender's own fields as these.
  const payload = botRequestPayload(record, messageId, args.from, args.images)
  const request = {
    ...key,
    fromBotId: record.fromBotId,
    depth: record.depth,
    record: JSON.stringify(record)
  }
  /** `reserved`: the request's place is already held, so only its mail is stored. */
  /** `held`: the chat a failed turn holds that this request queues in, named to the sender. */
  const admit = (address: string, reserved = false, held?: HeldChat | null) => {
    const recipient =
      address.startsWith('run:') && receiving.via === 'address'
        ? { ok: true as const, to: address, runId: address.slice('run:'.length) }
        : resolveBareOrchestrationRecipient({
            runtime,
            db,
            handle: address,
            senderRunId: args.senderRunId,
            senderCoordinates: (runId) => db.getCoordinatedRun(args.sender, runId) !== undefined
          })
    if (!recipient.ok) {
      throw new OrchestrationError(recipient.code, recipient.message)
    }
    // The bot may have been paused or removed while the Chat was found.
    check()
    runtimeBotGroups(runtime).assertPeerScope(groupScope)
    const mail = {
      id: messageId,
      from: args.from,
      ...handoffMailbox(recipient, address),
      subject: params.subject,
      body: params.body,
      type: purpose,
      priority: params.priority,
      threadId: params.threadId,
      payload,
      knotportAuthored: 'bot-request' as const,
      senderPaneKey: args.senderPaneKey,
      answerSenderSnapshot: args.senderSnapshot
    }
    const admission: BotRequestAdmission = reserved
      ? { kind: 'sent', message: db.admitReservedBotRequest(mail, args.onAdmitted) }
      : db.admitBotRequest({ ...request, message: mail, onAdmitted: args.onAdmitted })
    if (admission.kind !== 'sent') {
      return blockedReceipt(admission)
    }
    const { message } = admission
    args.delivery.id = message.id
    runtimeBotGroups(runtime).noteMailed(groupScope?.operationId, target.id)
    const publish = () => card.write({ messageId: message.id })
    if (args.afterReceipt) {
      args.afterReceipt(publish)
    } else {
      publish()
    }
    const sent = recordReceiptForPostCommitNudge(
      args.recordMutationReceipt,
      { message: exposeMessage(message), next: heldChatSentNext(record, held) },
      () => runtime.notifyMessageArrived(message.to_handle, message.type)
    )
    args.delivery.nudge = sent.nudge
    return { sent: true, receipt: sent.receipt }
  }
  /** `--chat new`: the request opens a chat the bot starts for it, shown in its tab bar. */
  const inNewChat = () => {
    // Held before the chat is made, so a competing send makes none.
    const reservation = db.reserveBotRequest({ ...request, messageId })
    if (reservation.kind !== 'reserved') {
      return Promise.resolve(blockedReceipt(reservation).receipt)
    }
    return admitInNewChat(runtime, target, record, args.from, params.subject, {
      listeningModel: args.listeningModel,
      admit: (address) => admit(address, true),
      release: () => db.releaseBotRequest(messageId)
    })
  }
  if (groupScope) {
    return admit(sessionAddress(groupScope.target.sessionId)).receipt
  }
  // Whoever the sending turn acts for, the request lands where it was addressed; its record says who asked.
  if (receiving.newChat) {
    return inNewChat()
  }
  // A chat whose last turn failed queues it like its owner's own follow-ups; the sender is told.
  if (receiving.via === 'address') {
    const home = receiving.chat !== null && receiving.chat === target.chatSessionId
    return admit(args.to, false, await failureHeldChat(runtime, receiving.chat, home)).receipt
  }
  // Held through the store, so a new Chat can't retire it before mailing; a teammate's goes to their Home.
  return runtimeBotChats(runtime).withChat(target.id, teammate ?? 'owner', async (sessionId) => {
    const held = await failureHeldChat(runtime, sessionId, true)
    return admit(sessionAddress(sessionId), false, held).receipt
  })
}
