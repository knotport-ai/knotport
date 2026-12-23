// `bots.items.deliver` (`bot item deliver`): the result handed over as the item's next revision. By default
// it asks nothing and closes the item once its work clears. It asks the owner to accept it when they said so
// (on the bot or the item), the bot says it must (`needsAcceptance`, with why) or the work is local-only; the
// host writes that ask, so its Accept (which closes the item) and Request changes are never a bot's to grant or skip. The store
// numbers the revision (bot-item-delivery-ledger.ts). How far the work got is what the bot says, else what
// the item's linked PRs say, else unstated.
import { BOT_ITEM_DELIVERY_MATURITY_ADVICE } from '../../../../shared/bots/bot-item-ask-advice'
import { botItemDeliveryAsk } from '../../../../shared/bots/bot-item-delivery'
import {
  inferBotItemDeliveryMaturity,
  type BotItemDeliveryRevisionMark
} from '../../../../shared/bots/bot-item-delivery-revision'
import { hasBotItemOpenWork } from '../../../../shared/bots/bot-item-open-work'
import {
  DELIVERY_ASK_NOT_POSTED_ADVICE,
  deliveryOpenQuestionAdvice,
  deliveryOpenWorkAdvice,
  joinBotItemAdvice
} from '../../../../shared/bots/bot-item-write-advice'
import type { BotItemLinkView } from '../../../../shared/bots/bot-items'
import type {
  BotItemsDeliverParams,
  BotItemsSetParams
} from '../../../../shared/rpc-contract/bots-items-params'
import { botItemClosesItself, botItemHoldsLocalWork } from '../../../bots/bot-item-acceptance'
import { botItemOpenWorkLines } from '../../../bots/bot-item-close-guard'
import { quietDeliveryReopens } from '../../../bots/bot-item-quiet-delivery'
import { assertBotItemVersion } from '../../../bots/bot-item-edit-validation'
import { BotItemError } from '../../../bots/bot-item-error'
import { linkWords, type BotItemSetInput } from '../../../bots/bot-items-input'
import type { BotItemLinkRecord, BotItemRecord } from '../../../bots/bot-items-schema'
import { assertBotItemOwnerWrite } from '../../../bots/bot-items-tables'
import type { RpcContext } from '../core'
import { admitBotItemFiles } from './bots-items-bot-files'
import type { BotItemWriter } from './bots-items-caller'
import { closingChatActsFor } from './bots-items-close-acts-for'
import { readBotItemOpenWork } from './bots-items-close-guard'
import { resolveSupersedes } from './bots-items-supersedes'
import {
  resolveItem,
  writeResult,
  writerOf,
  type BotItemWriteResult
} from './bots-items-write-support'

type SetBotItem = (
  params: BotItemsSetParams,
  context: RpcContext,
  host: Pick<BotItemSetInput, 'revision' | 'supersedes'>
) => Promise<BotItemWriteResult>

type RevisionFacts = Omit<BotItemDeliveryRevisionMark, 'rev'>

/** The states of the PRs linked to the item, directly or through its workers, as last read. */
function prStates(links: readonly BotItemLinkView[]): string[] {
  return links.flatMap((link) => {
    const pr = link.kind === 'pr' || link.kind === 'dispatch' ? link.pr : null
    return pr?.shown ? [pr.state] : []
  })
}

/** Why the bot says its owner must accept this one; null when it does not say so. */
function acceptanceReason({ needsAcceptance, why }: BotItemsDeliverParams): string | null {
  const reason = why?.trim()
  if (needsAcceptance && !reason) {
    throw new BotItemError(
      'invalid_argument',
      "--needs-acceptance needs --why '<why your owner must accept this first>'. Nothing was delivered."
    )
  }
  if (!needsAcceptance && why !== undefined) {
    throw new BotItemError(
      'invalid_argument',
      '--why goes with --needs-acceptance. Nothing was delivered.'
    )
  }
  return reason ?? null
}

export async function deliverBotItem(
  params: BotItemsDeliverParams,
  context: RpcContext,
  setItem: SetBotItem
): Promise<BotItemWriteResult> {
  const { callerSessionId, retryRequest, expectedVersion, summary, ask, files } = params
  const { maturity, commit, branch } = params
  if (!summary.trim()) {
    throw new BotItemError(
      'invalid_argument',
      'A delivery needs its --summary: what changed, where it is and how to check it.'
    )
  }
  const why = acceptanceReason(params)
  const writer = writerOf(params, context)
  // The close guard's light link read: open PRs from workers, and each linked PR as last read.
  const { botItems } = context.runtime
  const store = botItems.store()
  const item = await resolveItem(store, params.item)
  const rawLinks = await store.links(item.uid)
  const links = rawLinks.length > 0 ? await botItems.join.readCloseGuardLinkViews(rawLinks) : []
  const stated = maturity ?? inferBotItemDeliveryMaturity(prStates(links))
  const revision: RevisionFacts = {
    ...(stated ? { maturity: stated } : {}),
    ...(commit ? { commit } : {}),
    ...(branch ? { branch } : {})
  }
  const replaced = await resolveSupersedes(context, params.supersedes, writer.actor, item)
  const facts = await store.closeFacts(item.uid)
  const quiet =
    why === null &&
    !botItemHoldsLocalWork(facts, stated) &&
    botItemClosesItself(facts, botItems.deliveriesClose(item.ownerBotId))
  const result = quiet
    ? await deliverQuietly({
        params,
        context,
        writer,
        item,
        rawLinks,
        links,
        revision,
        ...replaced.write
      })
    : await setItem(
        {
          callerSessionId,
          retryRequest,
          item: params.item,
          expectedVersion,
          status: 'needs_you',
          intent: 'verify',
          // The reason sits with the bot's own words, so every client shows it.
          ask: botItemDeliveryAsk(
            why === null ? summary : `${summary.trimEnd()}\n\n${why}`,
            ask?.trim() || undefined,
            stated
          ),
          files
        },
        context,
        { revision, ...replaced.write }
      )
  // Work a worker did may be anywhere from this machine to merged: the owner should see which.
  const unstated =
    !stated && rawLinks.some((link) => link.kind === 'dispatch') && result.eventId !== null
  const advice = joinBotItemAdvice([
    result.advice ?? null,
    replaced.advice,
    unstated ? BOT_ITEM_DELIVERY_MATURITY_ADVICE : null
  ])
  return advice ? { ...result, advice } : result
}

/** Records the delivery and closes the item, unless its work or a question of the bot's is still open: then
 *  it stays where it is, and the advice says what is open. */
async function deliverQuietly(delivery: {
  params: BotItemsDeliverParams
  context: RpcContext
  writer: BotItemWriter
  item: BotItemRecord
  rawLinks: readonly BotItemLinkRecord[]
  links: readonly BotItemLinkView[]
  revision: RevisionFacts
  supersedes?: string[]
}): Promise<BotItemWriteResult> {
  const { params, context, writer, item, rawLinks, links, revision, supersedes } = delivery
  const { botItems } = context.runtime
  // Refuse a stale or foreign write before reading PRs or admitting files; the transaction checks again.
  assertBotItemOwnerWrite(item, writer.actor, quietDeliveryReopens(item))
  assertBotItemVersion(item, params.expectedVersion)
  const openWork = await readBotItemOpenWork(context, links)
  const blocked = hasBotItemOpenWork(openWork)
  const attached = await admitBotItemFiles(context, item, params.summary, params.files)
  const { status, openQuestion, ...outcome } = await botItems.store().deliverQuietly(
    item.uid,
    {
      ...(params.expectedVersion === undefined ? {} : { expectedVersion: params.expectedVersion }),
      summary: attached.text,
      revision,
      ...(supersedes ? { supersedes } : {}),
      ...(attached.images.length > 0 ? { images: attached.images } : {}),
      ...(attached.admittedFiles ? { admittedFiles: attached.admittedFiles } : {}),
      deliveriesClose: botItems.deliveriesClose(item.ownerBotId),
      ...(blocked ? {} : { checkedLinks: rawLinks.map(linkWords) }),
      closedFor: await closingChatActsFor(context, writer, item.uid)
    },
    writer.actor
  )
  const result = await writeResult(context, outcome, writer)
  const advice = joinBotItemAdvice([
    status !== 'done' && blocked
      ? deliveryOpenWorkAdvice(item.number, openWork, botItemOpenWorkLines(openWork))
      : null,
    openQuestion ? deliveryOpenQuestionAdvice(item.number, openQuestion) : null,
    params.ask?.trim() ? DELIVERY_ASK_NOT_POSTED_ADVICE : null
  ])
  return advice ? { ...result, advice } : result
}
