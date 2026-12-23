/** Stores mail to a bot with Knotport's record of the request beside it, after the checks pass. */

import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import { runtimeBotGroups } from '../../../../../bots/bot-group-runtime'
import { resolveDelegatedBotLaunch } from '../../../../../bots/native-task-delegation'
import { matchesRunRecipient } from '../../../../orchestration/db/runs/run-coordinator-knotport-session'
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
import type { BotRequestAdmission } from '../../../../orchestration/db/bot-requests/bot-request-store'
import { prepareBotRequestAdmission } from './bot-request-admission'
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
import { resolveItem } from '../../bots-items-write-support'
import { exposeMessage } from './mailbox-message-receipt'
import { recordReceiptForPostCommitNudge } from './mutation-replay-nudge'
import { sendersOpenItem } from './bot-request-sender-item'
import { askedInConversation, buildBotRequestRecord } from './bot-request-record'
import type { PairedSender } from '../../../../../../shared/orchestration/mailbox/paired-sender-name'
import { resolveBareOrchestrationRecipient } from './recipient-routing'
import { sessionCallerOf } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { handoffMailbox } from '../../../../orchestration/dock/worker-dock-delegations'
import { statusNoteInstead } from './bot-status-note'
import { projectBotMail } from './bot-request-task'
import { botRequestGroupScope, groupRequestChat } from './bot-group-request-chat'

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

export type SendBotRequestArgs = ActingMail & {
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
    const group = await botRequestGroupScope(args.runtime, acting, receiving.bot)
    const named = groupRequestChat(group, args, receiving.bot.name)
    if (group || receiving.newChat || receiving.via === 'address') {
      return await admitBotRequestMail(args, card, asked, named, group)
    }
    return await runtimeBotChats(args.runtime).withChat(
      receiving.bot.id,
      args.teammate ?? 'owner',
      (id) => admitBotRequestMail(args, card, asked, id, null)
    )
  } catch (error) {
    card.refused(error)
    throw error
  }
}

async function admitBotRequestMail(
  args: SendBotRequestArgs,
  card: ReturnType<typeof ownerChatCard>,
  asked: Pick<BotRequestRecord, 'askedInConversation'>,
  landsIn: string | null,
  groupScope: Awaited<ReturnType<typeof botRequestGroupScope>>
): Promise<unknown> {
  const { runtime, db, params, receiving, acting } = args
  const proposed =
    receiving.newChat && args.listeningModel !== undefined
      ? await resolveDelegatedBotLaunch(runtime, receiving.bot, args.listeningModel)
      : undefined
  const admission = prepareBotRequestAdmission({
    runtime,
    receiving,
    acting,
    type: params.type,
    destination: landsIn,
    proposed
  })
  const { bot: target, purpose, recheck } = admission
  // Kept by uid: an item's number reads as a different item on a paired computer.
  const item = params.item ? await resolveItem(runtime.botItems.store(), params.item) : null
  const { record, key, runRecipient } = buildBotRequestRecord(
    args,
    admission,
    asked,
    landsIn,
    groupScope,
    item,
    item || groupScope || purpose !== 'handoff' ? null : await sendersOpenItem(runtime, db, args)
  )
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
    if (runRecipient && !matchesRunRecipient(db.getRun(runRecipient.runId), runRecipient)) {
      throw new OrchestrationError('permission_denied', 'Run coordinator changed before delivery.')
    }
    recheck(reserved ? address : undefined)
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
    return admitInNewChat(runtime, proposed ?? target, record, args.from, params.subject, {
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
  if (!landsIn) {
    throw new Error('No receiving Home Chat.')
  }
  return admit(sessionAddress(landsIn), false, await failureHeldChat(runtime, landsIn, true))
    .receipt
}
