// `bots.items.deliver` (`bot item deliver`): the result handed over as the item's next revision. It closes
// the item quietly only when nothing is left for anyone: no open question or linked work, a summary that asks
// nothing, and work with nothing to ship or already merged. Anything else asks the owner to check it, as does
// their word (on the bot or the item) or the bot's (`needsAcceptance`, with why); the host writes that ask,
// so its Accept (which closes the item) and Request changes are never a bot's to grant or skip. The owner's
// own leave to close it once its work clears keeps the quiet path, but never over a question, asked with
// `--ask` or in the summary's words (a review, an acceptance, a choice). Every check runs before anything is
// written; the PRs the summary names are linked in the delivery's own write, and watched once it is in. The
// store numbers the revision (bot-item-delivery-ledger.ts). How far the work got is what the bot says, else
// what the item's linked PRs say, else unstated.
import { BOT_ITEM_DELIVERY_MATURITY_ADVICE } from '../../../../shared/bots/bot-item-ask-advice'
import { botItemDeliveryAsk } from '../../../../shared/bots/bot-item-delivery'
import {
  inferBotItemDeliveryMaturity,
  type BotItemDeliveryRevisionMark
} from '../../../../shared/bots/bot-item-delivery-revision'
import {
  hasBotItemOpenWork,
  type BotItemOpenWork
} from '../../../../shared/bots/bot-item-open-work'
import { botOwnerAsksOf, botTextSaysPushed } from '../../../../shared/bots/bot-owner-ask-text'
import {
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
import { armBotItemPrWatches, planDeliveryPrs } from './bots-items-delivery-prs'
import {
  resolveItem,
  writeResult,
  writerOf,
  type BotItemWriteResult
} from './bots-items-write-support'

type SetBotItem = (
  params: BotItemsSetParams,
  context: RpcContext,
  host: Pick<BotItemSetInput, 'revision' | 'supersedes' | 'linkPrs'>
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
  const { callerSessionId, retryRequest, summary, ask, files } = params
  const { maturity, commit, branch } = params
  if (!summary.trim()) {
    throw new BotItemError(
      'invalid_argument',
      'A delivery needs its --summary: what changed, where it is and how to check it.'
    )
  }
  const why = acceptanceReason(params)
  const writer = writerOf(params, context)
  const { botItems } = context.runtime
  const store = botItems.store()
  const item = await resolveItem(store, params.item)
  // Everything that can refuse the delivery is checked before anything is written: the version the bot
  // read, that the item is its own, the items it replaces, and a pull request `pr-open` needs.
  assertBotItemVersion(item, params.expectedVersion)
  assertBotItemOwnerWrite(item, writer.actor, quietDeliveryReopens(item))
  const replaced = await resolveSupersedes(context, params.supersedes, writer.actor, item)
  const prs = await planDeliveryPrs(store, item, [summary, branch])
  // The close guard's light link read, the delivery's new pull requests among the links.
  const rawLinks = prs.links
  const links = rawLinks.length > 0 ? await botItems.join.readCloseGuardLinkViews(rawLinks) : []
  const linkedPrs = rawLinks.flatMap((link) => (link.kind === 'pr' ? [link.ref] : []))
  if (maturity === 'pr-open' && linkedPrs.length === 0 && prStates(links).length === 0) {
    throw new BotItemError(
      'invalid_argument',
      `--maturity pr-open needs its pull request: name it in --summary (owner/repo#n or its link) or run \`knotport bot item link ${item.number} pr:<owner/repo#n>\` first. Nothing was delivered.`
    )
  }
  const stated = maturity ?? inferBotItemDeliveryMaturity(prStates(links))
  const revision: RevisionFacts = {
    ...(stated ? { maturity: stated } : {}),
    ...(commit ? { commit } : {}),
    ...(branch ? { branch } : {})
  }
  const host = {
    revision,
    ...replaced.write,
    ...(prs.fresh.length > 0 ? { linkPrs: prs.fresh } : {})
  }
  const facts = await store.closeFacts(item.uid)
  // A question for the owner, asked or in the summary's own words, always waits for their answer: the
  // owner's leave to close the item is for work that needs nothing more from them.
  const asksOwner = Boolean(ask?.trim()) || botOwnerAsksOf(summary).length > 0
  const mayClose =
    why === null &&
    !asksOwner &&
    !botItemHoldsLocalWork(facts, stated) &&
    botItemClosesItself(facts, botItems.deliveriesClose(item.ownerBotId))
  const openWork = mayClose ? await readBotItemOpenWork(context, links) : null
  // The owner's own leave to close it once its work clears waits for that work instead of asking.
  const quiet =
    mayClose &&
    (facts.autoClose === true ||
      (!deliveryLeavesOwnerWork(params, stated) && !hasBotItemOpenWork(openWork!)))
  const result = quiet
    ? await deliverQuietly({
        params,
        context,
        writer,
        item,
        rawLinks,
        openWork: openWork!,
        expectedVersion: params.expectedVersion,
        ...host
      })
    : await setItem(
        {
          callerSessionId,
          retryRequest,
          item: params.item,
          expectedVersion: params.expectedVersion,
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
        host
      )
  // Watched once the write that linked them is in; a refused delivery watches nothing.
  const watched = stated === 'pr-open' ? linkedPrs : prs.fresh
  if (watched.length > 0) {
    const written = (await store.get(item.uid)) ?? item
    await armBotItemPrWatches(store, written, watched)
  }
  // Work a worker did may be anywhere from this machine to merged: the owner should see which.
  const unstated =
    !stated && rawLinks.some((link) => link.kind === 'dispatch') && result.eventId !== null
  const advice = joinBotItemAdvice([
    result.advice ?? null,
    replaced.advice,
    prs.advice,
    unstated ? BOT_ITEM_DELIVERY_MATURITY_ADVICE : null
  ])
  return advice ? { ...result, advice } : result
}

/** Something in the delivery is still the owner's to check or settle: it asks them, says the work was pushed
 *  or sits on a branch, or the work is somewhere short of merged. */
function deliveryLeavesOwnerWork(
  { summary, ask, branch }: BotItemsDeliverParams,
  stated: BotItemDeliveryRevisionMark['maturity'] | null
): boolean {
  if (ask?.trim() || botOwnerAsksOf(summary).length > 0) {
    return true
  }
  if (stated === 'none' || stated === 'merged') {
    return false
  }
  return stated !== null || Boolean(branch?.trim()) || botTextSaysPushed(summary)
}

/** Records the delivery and closes the item, unless its work or a question of the bot's is still open: then
 *  it stays where it is, and the advice says what is open. */
async function deliverQuietly(delivery: {
  params: BotItemsDeliverParams
  context: RpcContext
  writer: BotItemWriter
  item: BotItemRecord
  rawLinks: readonly BotItemLinkRecord[]
  openWork: BotItemOpenWork
  expectedVersion: number | undefined
  revision: RevisionFacts
  supersedes?: string[]
  linkPrs?: string[]
}): Promise<BotItemWriteResult> {
  const { params, context, writer, item, rawLinks, openWork, revision, supersedes } = delivery
  const { linkPrs } = delivery
  const { expectedVersion } = delivery
  const { botItems } = context.runtime
  // Refuse a foreign write before admitting files; the transaction checks again.
  assertBotItemOwnerWrite(item, writer.actor, quietDeliveryReopens(item))
  const blocked = hasBotItemOpenWork(openWork)
  const attached = await admitBotItemFiles(context, item, params.summary, params.files)
  const { status, openQuestion, ...outcome } = await botItems.store().deliverQuietly(
    item.uid,
    {
      ...(expectedVersion === undefined ? {} : { expectedVersion }),
      summary: attached.text,
      revision,
      ...(supersedes ? { supersedes } : {}),
      ...(linkPrs ? { linkPrs } : {}),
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
    openQuestion ? deliveryOpenQuestionAdvice(item.number, openQuestion) : null
  ])
  return advice ? { ...result, advice } : result
}
