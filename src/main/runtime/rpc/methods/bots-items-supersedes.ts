// `--supersedes` before the store: the items the numbers name, refused here so nothing is mailed or admitted
// for a write that can't happen (the transaction checks again), and what is still open on them, which
// closing them does not stop.
import { hasBotItemOpenWork } from '../../../../shared/bots/bot-item-open-work'
import {
  joinBotItemAdvice,
  supersededOpenWorkAdvice,
  type BotItemWriteAdvice
} from '../../../../shared/bots/bot-item-write-advice'
import { botItemOpenWorkLines } from '../../../bots/bot-item-close-guard'
import { assertBotItemsSupersedable } from '../../../bots/bot-item-supersedes'
import type { BotItemBotActor } from '../../../bots/bot-items-input'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import type { RpcContext } from '../core'
import { readBotItemOpenWork } from './bots-items-close-guard'
import { resolveItem } from './bots-items-write-support'

export type BotItemSupersedeTargets = {
  /** What the store write takes; empty when the caller named none. */
  write: { supersedes?: string[] }
  advice: BotItemWriteAdvice | null
}

export async function resolveSupersedes(
  context: RpcContext,
  refs: readonly string[] | undefined,
  actor: BotItemBotActor,
  replacement?: Pick<BotItemRecord, 'uid'>
): Promise<BotItemSupersedeTargets> {
  if (!refs?.length) {
    return { write: {}, advice: null }
  }
  const { botItems } = context.runtime
  const store = botItems.store()
  const items = await Promise.all(refs.map((ref) => resolveItem(store, ref)))
  assertBotItemsSupersedable(items, actor, replacement)
  const unique = [...new Map(items.map((item) => [item.uid, item])).values()]
  const advice = await Promise.all(
    unique.map(async (item) => {
      const links = await store.links(item.uid)
      const openWork = await readBotItemOpenWork(
        context,
        links.length > 0 ? await botItems.join.readCloseGuardLinkViews(links) : []
      )
      return hasBotItemOpenWork(openWork)
        ? supersededOpenWorkAdvice(item.number, openWork, botItemOpenWorkLines(openWork))
        : null
    })
  )
  return {
    write: { supersedes: unique.map(({ uid }) => uid) },
    advice: joinBotItemAdvice(advice)
  }
}
