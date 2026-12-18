// `bots.items.deliver` (`bot item deliver`): the result handed over for the owner's acceptance, as the
// item's next revision. The host writes the ask, so its Accept (which closes the item) and Request changes
// are never a bot's to grant or skip; the store numbers the revision (bot-item-delivery-ledger.ts). How far
// the work got is what the bot says, else what the item's linked PRs say, else unstated.
import { BOT_ITEM_DELIVERY_MATURITY_ADVICE } from '../../../../shared/bots/bot-item-ask-advice'
import { botItemDeliveryAsk } from '../../../../shared/bots/bot-item-delivery'
import {
  inferBotItemDeliveryMaturity,
  type BotItemDeliveryMaturity
} from '../../../../shared/bots/bot-item-delivery-revision'
import type { BotItemLinkView } from '../../../../shared/bots/bot-items'
import type {
  BotItemsDeliverParams,
  BotItemsSetParams
} from '../../../../shared/rpc-contract/bots-items-params'
import { BotItemError } from '../../../bots/bot-item-error'
import type { BotItemSetInput } from '../../../bots/bot-items-input'
import type { RpcContext } from '../core'
import { resolveItem, writerOf, type BotItemWriteResult } from './bots-items-write-support'

type SetBotItem = (
  params: BotItemsSetParams,
  context: RpcContext,
  host: Pick<BotItemSetInput, 'revision'>
) => Promise<BotItemWriteResult>

/** The states of the PRs linked to the item, directly or through its workers, as last read. */
function prStates(links: readonly BotItemLinkView[]): string[] {
  return links.flatMap((link) => {
    const pr = link.kind === 'pr' || link.kind === 'dispatch' ? link.pr : null
    return pr?.shown ? [pr.state] : []
  })
}

export async function deliverBotItem(
  params: BotItemsDeliverParams,
  context: RpcContext,
  setItem: SetBotItem
): Promise<BotItemWriteResult> {
  const { callerSessionId, retryRequest, item, expectedVersion, summary, ask, files } = params
  const { maturity, commit, branch } = params
  if (!summary.trim()) {
    throw new BotItemError(
      'invalid_argument',
      'A delivery needs its --summary: what changed, where it is and how to check it.'
    )
  }
  writerOf(params, context)
  // The close guard's light link read: open PRs from workers, and each linked PR as last read.
  const { botItems } = context.runtime
  const store = botItems.store()
  const rawLinks = await store.links((await resolveItem(store, item)).uid)
  const links = rawLinks.length > 0 ? await botItems.join.readCloseGuardLinkViews(rawLinks) : []
  const stated: BotItemDeliveryMaturity | null =
    maturity ?? inferBotItemDeliveryMaturity(prStates(links))
  const result = await setItem(
    {
      callerSessionId,
      retryRequest,
      item,
      expectedVersion,
      status: 'needs_you',
      intent: 'verify',
      ask: botItemDeliveryAsk(summary, ask?.trim() || undefined),
      files
    },
    context,
    {
      revision: {
        ...(stated ? { maturity: stated } : {}),
        ...(commit ? { commit } : {}),
        ...(branch ? { branch } : {})
      }
    }
  )
  // Work a worker did may be anywhere from this machine to merged: the owner should see which.
  const unstated = !stated && rawLinks.some((link) => link.kind === 'dispatch')
  return unstated && result.eventId !== null
    ? { ...result, advice: BOT_ITEM_DELIVERY_MATURITY_ADVICE }
    : result
}
