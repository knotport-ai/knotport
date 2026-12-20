// `worker-start --item`: the start names the item as its origin, honored from any agent's own chat on this
// computer (never a worker or background run), on an open item; the worker is the caller's own. The Dispatch then keeps
// `bot-item:<uid>`, and the items host links it from orchestration's own record.
import { isOpenBotItemStatus } from '../../../../shared/bots/bot-items'
import { BotItemError } from '../../../bots/bot-item-error'
import { assertBotItemLinkRoom } from '../../../bots/bot-items-input'
import { lineageAncestors } from '../../../bots/bot-item-dispatch-facts'
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'
import type { RpcContext } from '../core'
import { isBackgroundSharedBotSession } from '../../../../shared/bots/bot-group'
import { itemsAccess, itemsWriter } from './bots-items-caller'
import { resolveItem } from './bots-items-write-support'

export const BOT_ITEM_ORIGIN_PREFIX = 'bot-item:'

/** What worker-start's receipt names, so a wrong `--item` number is seen at once. */
export type LinkedBotItem = { number: number; title: string; chatTitle: string | null }

/** The checked origin to record, `bot-item:<uid>`, and the item it links; refused for anything else. */
export async function checkedWorkerOrigin(
  origin: string,
  context: Pick<RpcContext, 'runtime' | 'orchestrationCaller'>,
  /** A follow-up's Dispatch: a chain the item links already adds no link. */
  followUpOf?: string
): Promise<{ origin: string; itemUid: string; linkedItem: LinkedBotItem }> {
  if (!origin.startsWith(BOT_ITEM_ORIGIN_PREFIX)) {
    throw new BotItemError('invalid_argument', 'A worker origin is set by `worker-start --item`.')
  }
  context.runtime.bots.assertEnabled()
  const sessionId = sessionCallerOf(context.orchestrationCaller)?.sessionId ?? undefined
  // The caller's session comes from its credentials, not its say-so.
  const writer = itemsWriter(sessionId, { runtime: context.runtime, pairedDeviceId: undefined })
  const store = context.runtime.botItems.store()
  const item = await resolveItem(store, origin.slice(BOT_ITEM_ORIGIN_PREFIX.length))
  if (!isOpenBotItemStatus(item.status)) {
    const closed = item.status === 'done' ? 'done' : 'canceled'
    throw new BotItemError(
      'item_closed',
      item.ownerBotId === writer.bot.id
        ? `Item ${item.number} is ${closed}; reopen it with \`knotport bot item set ${item.number} --status in-progress\`, or add a new one.`
        : `Item ${item.number} is ${closed}. Ask its bot.`
    )
  }
  // Refused before the worker starts: a full item would leave it running unlinked.
  const links = await store.links(item.uid)
  const continues = followUpOf
    ? lineageAncestors(context.runtime.getOrchestrationDb(), followUpOf)
    : []
  if (!links.some((link) => link.kind === 'dispatch' && continues.includes(link.ref))) {
    assertBotItemLinkRoom(links.length)
  }
  return {
    origin: `${BOT_ITEM_ORIGIN_PREFIX}${item.uid}`,
    itemUid: item.uid,
    linkedItem: {
      number: item.number,
      title: item.title,
      chatTitle: context.runtime.botItems.owningChat(item).title
    }
  }
}

/** A successful local start is never retried because its optional tracking advice failed. */
export function withBotItemReminder(receipt: unknown, ctx: RpcContext): unknown {
  const session = sessionCallerOf(ctx.orchestrationCaller)
  if (
    !session ||
    session.terminalHandle ||
    ctx.pairedDeviceId ||
    ctx.callerScope?.kind === 'bot-share' ||
    isBackgroundSharedBotSession(session.sessionId) ||
    !receipt ||
    typeof receipt !== 'object' ||
    !('state' in receipt) ||
    (receipt.state !== 'ready' && receipt.state !== 'starting') ||
    !('dispatchId' in receipt) ||
    typeof receipt.dispatchId !== 'string'
  ) {
    return receipt
  }
  try {
    const writer = itemsWriter(session.sessionId, ctx)
    if (
      writer.peopleOrigin ||
      writer.bot.remoteBot ||
      writer.bot.shareViewer ||
      writer.actsForAccounts ||
      itemsAccess(ctx).kind !== 'everyone' ||
      !['home', 'chat'].includes(writer.source.kind)
    ) {
      return receipt
    }
    return {
      ...receipt,
      itemReminder: `This worker has no item. Reuse a matching item from knotport bot item list or create one with knotport bot item add --title '...' --status in-progress. Attach this worker with knotport bot item link <n> dispatch:${receipt.dispatchId}. Start future workers with --item <n>.`
    }
  } catch {
    // Non-bot, worker and background sessions cannot write items.
    return receipt
  }
}
