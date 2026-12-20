import { isAppleSource } from './apple-events'
// A Connect card shows only in the bot's Knotport chat. When that chat answers a Slack, Linear or GitHub
// thread, the offer's answer tells the bot so, and how its owner gets from the thread to the card.
import {
  conversationPlaceText,
  type ExternalConversationLink
} from '../connectors/external-conversation-link'
import { CONNECTOR_OFFER_NAMES, addAccessWhat, type ConnectorOffer } from './bot-connector-offer'

type ThreadLink = Pick<ExternalConversationLink, 'source' | 'bot' | 'place'>

/** What the card does beyond the offer itself: Google's Connected card adds another account. */
export type ConnectorOfferCardKind = { googleAnotherAccount?: boolean }

/**
 * The line the bot ends a Slack answer with. Knotport Cloud puts its "Open this thread in Knotport" link under
 * a Slack answer that asks, in English and on one line, to open, answer or check something in Knotport,
 * so this line always starts "Open Knotport to" (pinned against the cloud's pattern in the tests).
 */
export function connectorOfferOpenLine(
  offer: ConnectorOffer,
  kind: ConnectorOfferCardKind = {}
): string {
  if (offer.signIn || offer.source === 'webhook') {
    return 'Open Knotport to sign in to Knotport Cloud.'
  }
  if (offer.source === 'google' && kind.googleAnotherAccount) {
    return 'Open Knotport to add another Google account.'
  }
  if (offer.source === 'mcp') {
    return 'Open Knotport to connect the MCP server.'
  }
  if (!isAppleSource(offer.source) && offer.addAccess && offer.source !== 'google') {
    return `Open Knotport to add ${addAccessWhat(offer.source)}.`
  }
  return `Open Knotport to connect ${CONNECTOR_OFFER_NAMES[offer.source]}.`
}

/**
 * What the offer's answer adds when the turn answers a conversation outside Knotport (`link`, given only
 * then): that the card isn't there, and how the owner reaches it. Slack's link comes from the line
 * (as plain text: the cloud adds it to no table), Linear's from its agent session; GitHub has none.
 * Null for another bot's link.
 */
export function connectorOfferThreadNote(
  botId: string,
  link: ThreadLink | null | undefined,
  offer: ConnectorOffer,
  kind: ConnectorOfferCardKind = {}
): string | null {
  if (!link || link.bot?.botId !== botId) {
    return null
  }
  const shown = `The card shows only in Knotport, not in ${conversationPlaceText(link)}, so don't say it is there. Your final message goes there.`
  if (link.source === 'slack') {
    return `${shown} End it with this line, word for word and in English even if the rest is in another language, and put no table in that message: "${connectorOfferOpenLine(offer, kind)}" Knotport then adds a link to this chat under it, so don't write one yourself.`
  }
  const linear =
    link.source === 'linear'
      ? " Linear's agent session on the issue shows Open in Knotport, which opens this chat."
      : ''
  return `${shown} Say in it that the card is waiting in Knotport.${linear}`
}
