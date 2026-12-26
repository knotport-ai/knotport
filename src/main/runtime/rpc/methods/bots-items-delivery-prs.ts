// The pull requests a bot names: read from a delivery's words before it is weighed, linked to the item in
// the delivery's own write (so an open one keeps the item visible, and a refused delivery links none), and
// watched for the item once that write is in. A repository named without its owner resolves against the
// repositories the bot's items already link; when those don't settle it, the bot hears how to link it.
import { botItemPrRefsRead } from '../../../../shared/bots/bot-item-pr-refs'
import type { BotItemWriteAdvice } from '../../../../shared/bots/bot-item-write-advice'
import type { BotItemsRemote } from '../../../bots/bot-items-ops'
import type { BotItemLinkRecord, BotItemRecord } from '../../../bots/bot-items-schema'

/** Starts the item's watch on each linked pull request it isn't already watching. Best effort: a watch
 *  that can't start leaves the link as it is. */
export async function armBotItemPrWatches(
  store: Pick<BotItemsRemote, 'prWatchArm'>,
  item: Pick<BotItemRecord, 'uid' | 'ownerBotId' | 'chatId' | 'lastEventId'>,
  prs: readonly string[],
  now = Date.now()
): Promise<void> {
  for (const prSubject of prs) {
    await store
      .prWatchArm({
        botId: item.ownerBotId,
        prSubject,
        itemUid: item.uid,
        chatId: item.chatId,
        lastEventId: item.lastEventId,
        now
      })
      .catch((error: unknown) => console.warn('[bots] items: watching a linked PR failed', error))
  }
}

export type BotItemDeliveryPrs = {
  /** The item's links with the delivery's new pull requests among them, as its write will leave them. */
  links: BotItemLinkRecord[]
  /** The pull requests the delivery links, not linked yet. */
  fresh: string[]
  advice: BotItemWriteAdvice | null
}

/** The pull requests a delivery's words name that the item doesn't link yet: nothing is written here. */
export async function planDeliveryPrs(
  store: Pick<BotItemsRemote, 'links' | 'prRepos'>,
  item: Pick<BotItemRecord, 'uid' | 'number' | 'ownerBotId'>,
  texts: readonly (string | null | undefined)[]
): Promise<BotItemDeliveryPrs> {
  const held = await store.links(item.uid)
  const linked = new Set(
    held.flatMap((link) => (link.kind === 'pr' ? [link.ref.toLowerCase()] : []))
  )
  // More known repositories only resolve more short references: a failed read resolves none.
  const known = await Promise.resolve()
    .then(() => store.prRepos(item.ownerBotId))
    .catch((): string[] => [])
  const read = botItemPrRefsRead(texts, {
    repos: [
      ...held.flatMap((link) => (link.kind === 'pr' ? [link.ref.split('#')[0]!] : [])),
      ...known
    ]
  })
  const fresh = read.refs.filter((ref) => !linked.has(ref.toLowerCase()))
  const added = fresh.map((ref): BotItemLinkRecord => ({
    itemUid: item.uid,
    kind: 'pr',
    ref,
    addedEvent: 0
  }))
  const advice: BotItemWriteAdvice | null =
    read.unresolved.length > 0
      ? {
          codes: ['unresolved_pr'],
          tip: `Knotport can't tell whose repository ${read.unresolved.join(', ')} is, so it linked nothing for it. If it is a pull request, link it: \`knotport bot item link ${item.number} pr:<owner/repo#n>\`.`
        }
      : null
  return { links: [...held, ...added], fresh, advice }
}
