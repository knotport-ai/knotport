// RPC-side close guard enforcement for bot item writes (`done`, `cancel`, `set --status done|canceled`):
// first the owner's acceptance (a bot's Done on a deliverable item), which `--force` never bypasses,
// then open work (PRs, workers, waits), which `--force --reason` may close over.
import { assertBotItemAcceptance } from '../../../bots/bot-item-acceptance'
import {
  assertBotItemCloseAllowed,
  inspectBotItemCloseGuard
} from '../../../bots/bot-item-close-guard'
import type { BotItemLinkView } from '../../../../shared/bots/bot-items'
import type { BotItemOpenWork } from '../../../../shared/bots/bot-item-open-work'
import { latestBotItemWorkDoneAt } from '../../../bots/bot-item-gate-view'
import { assertBotItemCloseForceArgs, linkWords } from '../../../bots/bot-items-input'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { assertBotItemOwnerWrite } from '../../../bots/bot-items-tables'
import type { RpcContext } from '../core'
import type { BotItemWriter } from './bots-items-caller'

export async function checkBotItemCloseGuard(args: {
  context: RpcContext
  writer: BotItemWriter
  item: BotItemRecord
  to: 'done' | 'canceled'
  note?: string
  reason?: string
  force?: boolean
}): Promise<{ checkedLinks?: string[]; deliveriesClose?: boolean }> {
  const { context, writer, item, to, note, reason, force } = args
  context.signal?.throwIfAborted()
  assertBotItemOwnerWrite(item, writer.actor, to)
  assertBotItemCloseForceArgs({ to, note, reason, force })
  const { botItems } = context.runtime
  const rawLinks = await botItems.store().links(item.uid)
  context.signal?.throwIfAborted()
  let links: BotItemLinkView[] | null = null
  const policy: { deliveriesClose?: boolean } = {}
  if (to === 'done') {
    policy.deliveriesClose = botItems.deliveriesClose(item.ownerBotId)
    const facts = await botItems.store().closeFacts(item.uid)
    context.signal?.throwIfAborted()
    // A worker that settled after the owner last accepted hands over again: its result is new.
    links = rawLinks.length > 0 ? await botItems.join.readCloseGuardLinkViews(rawLinks) : []
    context.signal?.throwIfAborted()
    const latestWorkDoneAt = latestBotItemWorkDoneAt(links)
    assertBotItemAcceptance(item, facts, { force, latestWorkDoneAt, ...policy })
  }
  if (force) {
    return policy
  }
  links ??= rawLinks.length > 0 ? await botItems.join.readCloseGuardLinkViews(rawLinks) : []
  const openWork = await readBotItemOpenWork(context, links)
  assertBotItemCloseAllowed(item, to, openWork)
  return { checkedLinks: rawLinks.map(linkWords), ...policy }
}

/** What is still open on an item's links, its PRs read again first: a close waits for it. */
export async function readBotItemOpenWork(
  context: RpcContext,
  links: readonly BotItemLinkView[]
): Promise<BotItemOpenWork> {
  context.signal?.throwIfAborted()
  const { openWork } = await inspectBotItemCloseGuard(
    links,
    context.runtime.botItems.refreshPrState,
    Date.now,
    context.signal
  )
  context.signal?.throwIfAborted()
  return openWork
}
