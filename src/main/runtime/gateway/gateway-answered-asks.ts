// What became of each ask of a page. Only the ask's own item proves the owner answered it in full, read
// the way the desktop chat reads it; one that can't be read, isn't the owner's to read, was cut to fit,
// or changed while it was read stays the card it was.
import type { NativeChatMessage } from '../../../shared/native-chat/native-chat-types'
import {
  botDecisionOrigins,
  nativeChatBotNoteAskedItems,
  type BotDecisionHandoff,
  type NativeChatBotAskedItem
} from '../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import type {
  BotItemAskProofs,
  BotItemAskRef,
  ProvenBotItemAsk
} from '../../bots/bot-item-ask-proof'
import { BOT_ITEM_ASK_PROOF_LIMITS } from '../../bots/bot-item-ask-proof-limits'
import type { BotItemsRemote } from '../../bots/bot-items-ops'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type * as SharedTaskViews from '../rpc/methods/shared-task-views'
import type { GatewayPageCards } from './gateway-page-cards'

export type GatewayAnsweredAsk = NativeChatBotAskedItem &
  Required<Pick<NativeChatBotAskedItem, 'ownerId' | 'questionId'>>

/** `replaced`: a newer row asks about what is known to be the same item. `open`: not known to be
 *  answered. */
export type GatewayAskSource =
  | { state: 'replaced' | 'open' }
  | { state: 'answered'; ask: GatewayAnsweredAsk }

/** By the row that asks, then by the item its note names, each of which is a row of the phone's. */
export type GatewayPageAsks = ReadonlyMap<string, ReadonlyMap<string, GatewayAskSource>>

export const gatewayRowAsksOwner = (asks: GatewayPageAsks, rowId: string): boolean =>
  [...(asks.get(rowId)?.values() ?? [])].some(({ state }) => state === 'open')

type Asked = {
  row: string
  ownerBotId: string
  asked: NativeChatBotAskedItem
  number: number | undefined
  title: string | undefined
}
/** What the items themselves prove of asks, each named as its chat names it. */
export type GatewayAskProofs = {
  handoffs: readonly BotDecisionHandoff[]
  /** Whether the item the chat names is the one that asks, not one it was handed over from. */
  isByNamed: (ask: BotItemAskRef) => boolean
  isAnswered: (ask: BotItemAskRef) => boolean
}

const NOTHING_PROVEN: GatewayAskProofs = {
  handoffs: [],
  isByNamed: () => false,
  isAnswered: () => false
}
const keyOf = ({ ownerBotId, uid, questionId }: BotItemAskRef): string =>
  JSON.stringify([ownerBotId, uid, questionId])

function askedOnPage(shown: readonly NativeChatMessage[], botId: string): Asked[] {
  return shown.flatMap(({ id, botItemNote }) =>
    botItemNote
      ? nativeChatBotNoteAskedItems(botItemNote).map((asked) => {
          const entry = botItemNote.entries.find(({ uid }) => uid === asked.uid)
          return {
            row: id,
            ownerBotId: botItemNote.owner?.botId ?? botId,
            asked,
            number: entry?.number,
            title: entry?.title
          }
        })
      : []
  )
}

/** The owner's bots that work on this computer. */
const ownBots = (runtime: KnotportRuntimeService) =>
  runtime.bots.list().filter((bot) => bot.hostId === 'local' && !bot.remoteBot && !bot.shareViewer)

type Handoffs = Pick<typeof SharedTaskViews, 'isLocalOwnerBot' | 'readLocalOwnerHandoffs'>

const handingBots = (runtime: KnotportRuntimeService, { isLocalOwnerBot }: Handoffs) =>
  new Set(
    ownBots(runtime)
      .filter(isLocalOwnerBot)
      .map(({ id }) => id)
  )

/** The proofs, for as long as they hold: a call tells what is still proven at that moment. */
async function readProofs(
  runtime: KnotportRuntimeService,
  store: Pick<BotItemsRemote, 'askProofs' | 'ownerItemStandings'>,
  views: Handoffs,
  asks: readonly BotItemAskRef[]
): Promise<() => GatewayAskProofs> {
  const bots = ownBots(runtime).map(({ id }) => id)
  const handing = handingBots(runtime, views)
  const askers = new Set(asks.map(({ ownerBotId }) => ownerBotId))
  const proofs: BotItemAskProofs = await store.askProofs({
    asks,
    localBotIds: bots,
    handingBotIds: [...handing],
    handoffs: views
      .readLocalOwnerHandoffs(runtime, handing)
      .filter(({ mirrorBotId }) => askers.has(mirrorBotId))
  })
  const used = [
    ...proofs.answered,
    ...proofs.handedOver.flatMap(({ ask, origin }) => [ask, origin])
  ]
  // An item may be given away or ask again meanwhile: what it said before then proves nothing now. A
  // write sent before this is in the standings read next, and one sent after it is counted.
  const { itemWrites } = runtime.botItems
  const writes = new Map(used.map(({ uid }) => [uid, itemWrites.itemsRevision([uid])]))
  const standings =
    used.length === 0
      ? []
      : await store.ownerItemStandings(
          used.map(({ uid }) => uid),
          bots
        )
  const stood = ({ uid, ownerBotId, version }: ProvenBotItemAsk): boolean =>
    standings.some(
      (now) => now.uid === uid && now.ownerBotId === ownerBotId && now.version === version
    )
  const named = new Set(proofs.named.map(keyOf))
  return () => {
    const still = new Set(ownBots(runtime).map(({ id }) => id))
    const stillHanding = handingBots(runtime, views)
    const stands = (ask: ProvenBotItemAsk): boolean =>
      still.has(ask.ownerBotId) && stood(ask) && itemWrites.itemsUnchanged(writes.get(ask.uid)!)
    const answered = new Set(proofs.answered.filter(stands).map(keyOf))
    return {
      handoffs: proofs.handedOver
        .filter(({ ask, origin }) =>
          [ask, origin].every((each) => stillHanding.has(each.ownerBotId) && stands(each))
        )
        .map(({ ask, origin }) => ({
          kind: 'handoff',
          mirror: { botId: ask.ownerBotId, uid: ask.uid },
          origin: { ...origin, botId: origin.ownerBotId },
          question: { eventId: ask.questionId }
        })),
      isByNamed: (ask) => named.has(keyOf(ask)),
      isAnswered: (ask) => answered.has(keyOf(ask))
    }
  }
}

/** `mayRead` throws once the chat may no longer be read. Nothing is waited for between it and the read
 *  of the items. */
async function proofsOf(
  runtime: KnotportRuntimeService,
  asks: readonly BotItemAskRef[],
  mayRead: () => void
): Promise<() => GatewayAskProofs> {
  const nothing = (): GatewayAskProofs => NOTHING_PROVEN
  if (asks.length === 0) {
    return nothing
  }
  const unread = (): null => {
    console.warn("[gateway] What became of a chat's asks could not be read for a phone.")
    return null
  }
  const opened = await Promise.all([
    runtime.botItems.existingStore(false),
    import('../rpc/methods/shared-task-views')
  ]).catch(unread)
  mayRead()
  const [store, views] = opened ?? []
  return (
    (store && views && (await readProofs(runtime, store, views, asks).catch(unread))) ?? nothing
  )
}

const refOf = ({ ownerBotId, asked: { uid, questionId } }: Asked): BotItemAskRef | null =>
  questionId === undefined ? null : { ownerBotId, uid, questionId }

/** The asks of a page's rows, as they draw in the chat of `botId`, from what is proven of them. */
export function tellGatewayPageAsks(
  { shown, cut }: Pick<GatewayPageCards, 'shown' | 'cut'>,
  botId: string,
  { handoffs, isByNamed, isAnswered }: GatewayAskProofs
): GatewayPageAsks {
  const originOf = botDecisionOrigins({ hostId: 'local', botId, views: handoffs })
  const asks = askedOnPage(shown, botId).map((each) => {
    const { ownerBotId, asked, number, title } = each
    const origin = originOf(ownerBotId, asked)
    const item = origin ?? { botId: ownerBotId, uid: asked.uid, number, title }
    const ref = refOf(each)
    // One item can stand in for another's ask and ask one of its own. Only asks known to be of the same
    // item replace each other; any other is only ever the same as itself. One without an id is never
    // handed over.
    const isKnown = !ref || origin !== undefined || isByNamed(ref)
    const asker = JSON.stringify([item.botId, item.uid, ...(isKnown ? [] : [ref.questionId])])
    return { ...each, item, asker }
  })
  const newest = new Map<string, (typeof asks)[number]>()
  for (const each of asks) {
    const prior = newest.get(each.asker)?.asked.questionId
    const { questionId } = each.asked
    // A row that tells an older ask again doesn't replace the newer one.
    if (!prior || !questionId || Number(prior.slice(1)) < Number(questionId.slice(1))) {
      newest.set(each.asker, each)
    }
  }
  const sourceOf = (each: (typeof asks)[number]): GatewayAskSource => {
    if (newest.get(each.asker) !== each) {
      return { state: 'replaced' }
    }
    const { asked, item, row } = each
    const { questionId } = asked
    return questionId !== undefined &&
      !cut.has(row) &&
      isAnswered({ ownerBotId: item.botId, uid: item.uid, questionId })
      ? {
          state: 'answered',
          ask: {
            ...asked,
            ownerId: item.botId,
            uid: item.uid,
            number: item.number,
            title: item.title,
            questionId
          }
        }
      : { state: 'open' }
  }
  const sources = new Map<string, Map<string, GatewayAskSource>>()
  for (const each of asks) {
    const row = sources.get(each.row) ?? new Map<string, GatewayAskSource>()
    sources.set(each.row, row)
    const source = sourceOf(each)
    const other = row.get(each.asked.uid)
    // One row of the phone's can't be two asks: which of them it shows can't be told.
    row.set(
      each.asked.uid,
      other && !(other.state === 'replaced' && source.state === 'replaced')
        ? { state: 'open' }
        : source
    )
  }
  return sources
}

/** A call tells the asks of any of these cards as they stand at that moment, without waiting for
 *  anything. Only so many are looked up: those of the page first, then those `beyond` it. */
export async function readGatewayPageAsks(
  runtime: KnotportRuntimeService,
  botId: string,
  cards: GatewayPageCards,
  beyond: GatewayPageCards,
  mayRead: () => void
): Promise<(of: GatewayPageCards) => GatewayPageAsks> {
  // The newest asks of each, in its own order, before anything is read of any of them.
  const newestFirst = [cards, beyond].flatMap(({ shown }) =>
    askedOnPage(shown, botId)
      .toReversed()
      .flatMap((each) => refOf(each) ?? [])
  )
  const lookedUp = [...new Map(newestFirst.map((ask) => [keyOf(ask), ask])).values()].slice(
    0,
    BOT_ITEM_ASK_PROOF_LIMITS.asks
  )
  const proofs = await proofsOf(runtime, lookedUp, mayRead)
  return (of) => tellGatewayPageAsks(of, botId, proofs())
}
