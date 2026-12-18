import { BotItemError } from '../../../bots/bot-item-error'
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'
import type { RpcContext } from '../core'
import { sendToBot } from './orchestration/messaging/bot-request-send'

/** Sends as the verified calling chat, through the path `orchestration send --to bot:` takes, so the
 *  mail carries whom the turn acts for and its chain; resolves the session the request landed in. Its
 *  recipient wakes on `nudge`. */
export async function sendItemRequest(
  context: RpcContext,
  mail: {
    type: 'handoff' | 'status'
    to: string
    messageId: string
    subject: string
    body: string
    chatPicked?: boolean
    newChat?: boolean
    listeningModel?: string | null
    afterReceipt?: (write: () => void) => void
  }
): Promise<{ landed: string; nudge: () => void }> {
  const { runtime } = context
  const db = runtime.getOrchestrationDb()
  const caller = sessionCallerOf(context.orchestrationCaller)
  if (!caller) {
    throw new BotItemError('invalid_argument', "Run this from the bot's chat.")
  }
  const sent = await sendToBot(
    { ...context, orchestrationCaller: caller, recordMutationReceipt: undefined },
    {
      params: { subject: mail.subject, body: mail.body, type: mail.type },
      from: caller.address,
      to: mail.to,
      sender: caller,
      routing: { run: undefined },
      messageId: mail.messageId,
      holdNudge: true,
      newChat: mail.newChat,
      listeningModel: mail.listeningModel,
      afterReceipt: mail.afterReceipt,
      chatPicked: mail.chatPicked
    }
  )
  const message = sent ? db.getMessageById(mail.messageId) : undefined
  if (!sent) {
    throw new BotItemError('invalid_argument', `${mail.to} reaches no bot on this computer.`)
  }
  if (!message) {
    // A blocked admission answers with another send's receipt and stores nothing of this one.
    throw new BotItemError(
      'invalid_argument',
      'That bot already has this request, so nothing was written.'
    )
  }
  const prefix = 'knotport_session_id:'
  return {
    landed: message.to_handle.startsWith(prefix)
      ? message.to_handle.slice(prefix.length)
      : message.to_handle,
    nudge: sent.nudge
  }
}
