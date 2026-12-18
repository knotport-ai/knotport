// What the owner's acceptance gate knows, for an item's own view (the owner's and the bot's `show`): whether
// the owner let the bot close it, whether it is self-closing, and the delivery and acceptance ledger, with
// workers that settled after an acceptance superseding it, as the RPC close guard counts them.
import {
  isLiveBotItemWorker,
  type BotItem,
  type BotItemLinkView
} from '../../shared/bots/bot-items'
import { isBotItemSelfClosing, type BotItemCloseFacts } from './bot-item-acceptance'
import { settleBotItemDeliveryLedger } from './bot-item-delivery-ledger'

/** When the newest finished worker linked to the item settled; null while none has. */
export function latestBotItemWorkDoneAt(links: readonly BotItemLinkView[]): number | null {
  return links.reduce<number | null>(
    (latest, link) =>
      link.kind === 'dispatch' && link.settledAt !== null && !isLiveBotItemWorker(link.state)
        ? Math.max(latest ?? 0, link.settledAt)
        : latest,
    null
  )
}

export function botItemGateView(
  facts: BotItemCloseFacts,
  links: readonly BotItemLinkView[]
): Pick<BotItem, 'autoClose' | 'selfClosing' | 'deliveries'> {
  return {
    ...(facts.autoClose ? { autoClose: true as const } : {}),
    ...(isBotItemSelfClosing(facts) ? { selfClosing: true as const } : {}),
    ...(facts.revisions.length > 0
      ? {
          deliveries: settleBotItemDeliveryLedger(facts.revisions, latestBotItemWorkDoneAt(links))
        }
      : {})
  }
}
