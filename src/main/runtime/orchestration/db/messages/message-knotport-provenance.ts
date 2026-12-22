import { OrchestrationError } from '../../orchestration-error'
import { COLLAB_MAIL_SENDER } from '../../../../../shared/collab/collab-mail-sender'
import { BOT_ITEM_MAIL_SENDER } from '../../../../../shared/bots/bot-item-mail-sender'

export type KnotportAuthoredMail = 'item-mail' | 'bot-request' | 'consensus-notice'

/** The sender and payload of mail some caller wrote: it may not pose as Knotport's own item mail or
 *  carry a bot request's field, which make a receiver admit the payload's image paths. */
export function callerMailProvenance(msg: {
  from: string
  payload?: string
  knotportAuthored?: KnotportAuthoredMail
}): string | undefined {
  const { from, payload, knotportAuthored } = msg
  if (knotportAuthored === 'item-mail' || knotportAuthored === 'consensus-notice') {
    return payload
  }
  if (from === BOT_ITEM_MAIL_SENDER || from === COLLAB_MAIL_SENDER) {
    throw new OrchestrationError('invalid_argument', `${from} is Knotport's own sender.`)
  }
  if (knotportAuthored === 'bot-request' || !payload) {
    return payload
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return payload
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !('botRequest' in parsed)) {
    return payload
  }
  return JSON.stringify(
    Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== 'botRequest'))
  )
}
