// `worker-start --item`, or the one item the bot's running turn is about: the start names the item as its origin, honored from any agent's own chat on this
// computer (never a worker or background run), on an open item; the worker is the caller's own. The Dispatch then keeps
// `bot-item:<uid>`, and the items host links it from orchestration's own record.
import { isOpenBotItemStatus } from '../../../../shared/bots/bot-items'
import { BotItemError } from '../../../bots/bot-item-error'
import { assertBotItemLinkRoom } from '../../../bots/bot-items-input'
import { lineageAncestors } from '../../../bots/bot-item-dispatch-facts'
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'
import type { RpcContext } from '../core'
import { isBackgroundSharedBotSession } from '../../../../shared/bots/bot-group'
import { botUsedWorker } from '../../../bots/bot-workers-intro'
import { botItemMailRead } from '../../../bots/bot-item-handling'
import { runningTurnItemId } from '../../../bots/bot-running-turn'
import { itemsAccess, itemsWriter, type BotItemWriter } from './bots-items-caller'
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

/** The caller as the writer of its owner's items: a bot in a chat of its owner's, nothing else. */
function ownersItemWriter(ctx: RpcContext): BotItemWriter | null {
  const session = sessionCallerOf(ctx.orchestrationCaller)
  if (
    !session ||
    session.terminalHandle ||
    ctx.pairedDeviceId ||
    ctx.callerScope?.kind === 'bot-share' ||
    isBackgroundSharedBotSession(session.sessionId)
  ) {
    return null
  }
  try {
    const writer = itemsWriter(session.sessionId, ctx)
    return writer.peopleOrigin ||
      writer.bot.remoteBot ||
      writer.bot.shareViewer ||
      writer.actsForAccounts ||
      itemsAccess(ctx).kind !== 'everyone' ||
      !['home', 'chat'].includes(writer.source.kind)
      ? null
      : writer
  } catch {
    // Non-bot, worker and background sessions cannot write items.
    return null
  }
}

type TurnItem = {
  uid: string
  botId: string
  /** Whether that turn still runs and is about this item alone, looked at now. */
  isStill: () => boolean
}

/** The one item this chat's running turn added, or whose owner comment it was handed. None with more than
 *  one, once that turn is over, or while it can't be told what else the turn was handed. */
function turnItem(ctx: RpcContext): TurnItem | undefined {
  const writer = ownersItemWriter(ctx)
  const turn = writer ? runningTurnItemId(writer.sessionId) : null
  if (!writer || !turn) {
    return undefined
  }
  const read = botItemMailRead(ctx.runtime)
  const only = (): string | undefined => {
    const uids =
      runningTurnItemId(writer.sessionId) === turn
        ? ctx.runtime.botItems.handling.ofTurn(writer.sessionId, turn, read)
        : null
    return uids?.length === 1 ? uids[0] : undefined
  }
  const uid = only()
  return uid ? { uid, botId: writer.bot.id, isStill: () => only() === uid } : undefined
}

/** The checked item a worker started without `--item` is for: the bot's own open item, and the only one its
 *  turn is about from first to last. Else the bot says which. */
async function turnItemOrigin(
  ctx: RpcContext
): Promise<Awaited<ReturnType<typeof checkedWorkerOrigin>> | undefined> {
  const found = turnItem(ctx)
  const item = found ? await ctx.runtime.botItems.openedStore()?.get(found.uid) : null
  if (!found || !item || item.ownerBotId !== found.botId || !isOpenBotItemStatus(item.status)) {
    return undefined
  }
  const checked = await checkedWorkerOrigin(`${BOT_ITEM_ORIGIN_PREFIX}${item.uid}`, ctx)
  // Another item, or another turn, may have come in while this one was read and checked.
  return found.isStill() ? checked : undefined
}

/** The checked item a start is for: the one `--item` names, else, for a worker started afresh on this computer,
 *  the one its chat's running turn is about. A start never fails over an item nobody named. */
export async function workerStartOrigin(
  named: string | undefined,
  ctx: RpcContext,
  ownStart: boolean,
  followUpOf?: string
): Promise<Awaited<ReturnType<typeof checkedWorkerOrigin>> | undefined> {
  if (named !== undefined) {
    return checkedWorkerOrigin(named, ctx, followUpOf)
  }
  try {
    return ownStart ? await turnItemOrigin(ctx) : undefined
  } catch (error) {
    console.warn("[bots] a worker's item could not be read from its bot's turn", error)
    return undefined
  }
}

/** The first worker a bot starts for its owner owes them a card saying so: once it surely has the work,
 *  never for a start that failed, whose outcome is unknown or that still waits its turn. The worker
 *  already runs, so a card that can't be recorded never fails its start. */
export function noteOwnersBotUsedWorker(outcome: unknown, ctx: RpcContext): void {
  if (
    !outcome ||
    typeof outcome !== 'object' ||
    !('state' in outcome) ||
    outcome.state !== 'ready'
  ) {
    return
  }
  try {
    const writer = ownersItemWriter(ctx)
    if (writer) {
      botUsedWorker(ctx.runtime, writer.bot)
    }
  } catch (error) {
    console.warn("[bots] a bot's first worker could not be noted", error)
  }
}

/** A successful local start is never retried because its optional tracking advice failed. */
export function withBotItemReminder(receipt: unknown, ctx: RpcContext): unknown {
  if (
    !receipt ||
    typeof receipt !== 'object' ||
    !('state' in receipt) ||
    (receipt.state !== 'ready' && receipt.state !== 'starting') ||
    !('dispatchId' in receipt) ||
    typeof receipt.dispatchId !== 'string' ||
    !ownersItemWriter(ctx)
  ) {
    return receipt
  }
  return {
    ...receipt,
    itemReminder: `This worker has no item. Reuse a matching item from knotport bot item list or create one with knotport bot item add --title '...' --status in-progress. Attach this worker with knotport bot item link <n> dispatch:${receipt.dispatchId}. Start future workers with --item <n>.`
  }
}

/** The start's receipt as its bot reads it: the item it was linked to, or how to track it. */
export function withWorkerItemReceipt(
  started: unknown,
  ctx: RpcContext,
  start: { linkedItem?: LinkedBotItem; ownStart: boolean; fromChat: boolean }
): unknown {
  if (start.linkedItem) {
    return started && typeof started === 'object'
      ? { ...started, linkedItem: start.linkedItem }
      : started
  }
  return start.ownStart && start.fromChat ? withBotItemReminder(started, ctx) : started
}
