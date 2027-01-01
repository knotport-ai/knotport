// `bots.items.add`: an item in the caller's chat, or (`--for`, `--chat`) for another bot or another of
// its own chats. The second goes as ordinary bot request mail from the calling chat; the item is made
// in the chat the request landed in, right after it is stored and before that chat is woken. A crash
// between the two leaves mail naming an item never made.
import { addHandoffItem } from './bots-items-handoff'
import { listeningTrace } from '../../../speech/listening/trace'
import { createHash, randomUUID } from 'node:crypto'
import type { BotItemsAddParams } from '../../../../shared/rpc-contract/bots-items-params'
import { BotItemError } from '../../../bots/bot-item-error'
import { BOT_ITEM_LIMITS } from '../../../../shared/bots/bot-items'
import { botItemRequestMail } from '../../../bots/bot-items-mail-text'
import { runningTurnItemId } from '../../../bots/bot-running-turn'
import {
  assertBotItemAddable,
  uniqueBotItemLinks,
  type BotItemLinkInput
} from '../../../bots/bot-items-input'
import {
  actsForOwner,
  OWNER_ACTS_FOR,
  type BotRequestAsker
} from '../../../../shared/bots/bot-acts-for'
import { runtimeBotChats } from '../../../bots/bot-chat-session'
import { peopleOwnerTurnOriginRef } from '../../../bots/shared-groups/people-owner-turn-context'
import { sharedRunLineage } from '../../../bots/shared-groups/shared-run-lineage'
import { botRequestRecord } from './orchestration/messaging/bot-request-record'
import type { RpcContext } from '../core'
import type { BotItemWriter } from './bots-items-caller'
import { readBotTurnStart } from './orchestration/messaging/bot-turn-origin'
import { keptAskers } from './bots-items-close-acts-for'
import { BOT_NEW_CHAT, botChatAddress } from './orchestration/messaging/bot-chat-address'
import { assertBotAllowsMultiChat } from '../../../bots/chief-of-staff/single-session-guard'
import { readBotConversationActsFor } from '../../../bots/bot-conversation-acts-for'
import {
  botNamed,
  parseItemLink,
  parseWritableItemLink,
  writeResult,
  writerOf,
  type BotItemWriteResult
} from './bots-items-write-support'
import { botItemPeopleOfChat } from '../../../bots/bot-item-access'
import { sendItemRequest } from './bot-item-request'
import { resolveSupersedes } from './bots-items-supersedes'
import { joinBotItemAdvice } from '../../../../shared/bots/bot-item-write-advice'
export { sendItemRequest } from './bot-item-request'

// Claim the key synchronously before admission can open a new chat. The same
// deterministic primary key in the Item store also survives a lost receipt.
const admissions = new WeakMap<
  RpcContext['runtime'],
  Map<string, { scope: string; result: Promise<BotItemWriteResult> }>
>()

export async function addItem(
  params: BotItemsAddParams,
  context: RpcContext
): Promise<BotItemWriteResult> {
  const { runtime } = context
  const writer = writerOf(params, context)
  if (params.handoff) {
    return addHandoffItem(params.handoff, params, context, writer)
  }
  const listening = context.caller?.kind === 'desktop' && params.listeningModel !== undefined
  if (listening) {
    const origin = readBotConversationActsFor(runtime, writer.actor.chatId)
    if (
      params.chat !== BOT_NEW_CHAT ||
      !origin ||
      !actsForOwner(origin.actsFor) ||
      writer.peopleOrigin ||
      params.links?.length ||
      writer.actsForAccounts
    ) {
      throw new BotItemError('invalid_argument', 'Start the task from your own Bot chat.')
    }
  }
  const review = params.listeningReview
  if (listening && !review) {
    throw new BotItemError('invalid_argument', 'Review this task in the owner chat.')
  }
  if (!review) {
    return createItem(params, context, writer, listening)
  }
  if (!listening) {
    throw new BotItemError('invalid_argument', 'Review this task in the owner chat.')
  }
  const digest = createHash('sha256')
    .update(JSON.stringify([writer.actor.chatId, review.intentId, review.reviewedScopeVersion]))
    .digest('hex')
  const uid = [
    digest.slice(0, 8),
    digest.slice(8, 12),
    `8${digest.slice(13, 16)}`,
    `a${digest.slice(17, 20)}`,
    digest.slice(20, 32)
  ].join('-')
  const claims = admissions.get(runtime) ?? new Map()
  admissions.set(runtime, claims)
  const scope = JSON.stringify([params.forBot, params.description, params.title])
  const existing = claims.get(uid)
  if (existing) {
    if (existing.scope !== scope) {
      throw new BotItemError('invalid_argument', 'This scope has already been reviewed.')
    }
    listeningTrace()('idempotency-hit')
    return existing.result
  }
  const result = createItem(params, context, writer, true, uid)
  claims.set(uid, { scope, result })
  try {
    return await result
  } finally {
    claims.delete(uid)
  }
}

async function createItem(
  params: BotItemsAddParams,
  context: RpcContext,
  writer: BotItemWriter,
  listening: boolean,
  reviewUid?: string
): Promise<BotItemWriteResult> {
  const { runtime } = context
  const store = runtime.botItems.store()
  if (reviewUid) {
    const previous = await store.get(reviewUid)
    if (previous) {
      if (
        previous.madeBy?.chatId !== writer.actor.chatId ||
        previous.ownerBotId !== params.forBot ||
        previous.description !== params.description ||
        previous.actsForAccounts
      ) {
        throw new BotItemError('invalid_argument', 'This scope has already been reviewed.')
      }
      listeningTrace()('idempotency-hit')
      const [item] = await runtime.botItems.views([previous])
      return { item: item!, eventId: null, unchanged: true }
    }
  }
  const typed = (params.links ?? []).map((ref) => parseWritableItemLink(ref, '<n>'))
  const peopleOriginLink: BotItemLinkInput | null = writer.peopleOrigin
    ? {
        kind: 'url',
        ref: `knotport://people/${peopleOwnerTurnOriginRef(writer.peopleOrigin).replace(':', '/')}`
      }
    : null
  const { startedIn: turnOrigin, actsFor } = writer.peopleOrigin
    ? { startedIn: null, actsFor: [...OWNER_ACTS_FOR] }
    : await turnStart(context, writer)
  // A reviewed task is independent of the last turn in the owner chat.
  const startedIn = listening ? null : turnOrigin
  const withPeopleLink =
    peopleOriginLink && typed.length < BOT_ITEM_LIMITS.links ? [...typed, peopleOriginLink] : typed
  const links = uniqueBotItemLinks(
    startedIn ? withOrigin(withPeopleLink, startedIn) : withPeopleLink
  )
  const target = params.forBot
    ? botNamed(params.forBot, writer.bot, runtime.bots.list())
    : writer.bot
  if (params.supersedes?.length && target.id !== writer.bot.id) {
    throw new BotItemError(
      'invalid_argument',
      "--supersedes replaces your own items, so it doesn't go with --for. Nothing was added."
    )
  }
  const replaced = await resolveSupersedes(context, params.supersedes, writer.actor)
  const withAdvice = async (result: Promise<BotItemWriteResult>): Promise<BotItemWriteResult> => {
    const added = await result
    const advice = joinBotItemAdvice([added.advice ?? null, replaced.advice])
    return advice ? { ...added, advice } : added
  }
  const fields = {
    ...replaced.write,
    title: params.title,
    ...(params.description !== undefined ? { description: params.description } : {}),
    ...(params.doneMeans !== undefined ? { doneMeans: params.doneMeans } : {}),
    status: params.status ?? 'planned',
    links,
    ...(startedIn ? { startedIn } : {}),
    ...(writer.peopleOrigin?.runId ? { lineage: sharedRunLineage(writer.peopleOrigin) } : {}),
    ...(actsFor ? { actsFor } : {}),
    ...(params.selfClosing ? { selfClosing: true } : {})
  }
  if (target.id === writer.bot.id && params.chat === undefined) {
    if (writer.peopleOrigin) {
      const homeSessionId = await runtimeBotChats(runtime).ensure(writer.bot.id, 'owner')
      const homeChatId = runtime.botItems.chatRootOf(homeSessionId)
      const homeTitle = runtime.botItems.chatTitleOf(homeChatId)
      const outcome = await store.add(
        {
          ...fields,
          ownerBotId: writer.bot.id,
          chatId: homeChatId,
          source: runtime.botItems.chatSource(
            writer.bot,
            homeChatId,
            (id) => runtime.botItems.chatRootOf(id),
            homeTitle
          ),
          actsForAccounts: null
        },
        writer.actor
      )
      return withAdvice(writeResult(context, outcome, writer))
    }
    const turn = runningTurnItemId(writer.sessionId)
    const outcome = await store.add(
      {
        ...fields,
        ownerBotId: writer.bot.id,
        chatId: writer.actor.chatId,
        source: writer.source,
        actsForAccounts: writer.actsForAccounts
      },
      writer.actor
    )
    if (turn) {
      runtime.botItems.handling?.added(writer.sessionId, outcome.uid, turn)
    }
    return withAdvice(writeResult(context, outcome, writer))
  }
  assertBotItemAddable(fields)
  const uid = reviewUid ?? randomUUID()
  if (listening) {
    assertBotAllowsMultiChat(target, 'extra')
  }
  const to =
    params.chat && !listening
      ? await botChatAddress(runtime, `bot:${target.name}`, params.chat)
      : `bot:${listening ? target.id : target.name}`
  let publish: (() => void) | undefined
  const messageId = `msg_item_${uid.replaceAll('-', '')}`
  const sent = await sendItemRequest(context, {
    afterReceipt: listening
      ? (write) => {
          publish = write
        }
      : undefined,
    type: 'handoff',
    newChat: listening,
    listeningModel: listening ? params.listeningModel : undefined,
    to,
    messageId,
    ...botItemRequestMail({ uid, ...fields, doneMeans: params.doneMeans ?? null })
  })
  try {
    const chatId = runtime.botItems.chatRootOf(sent.landed)
    const title = runtime.botItems.chatTitleOf(chatId)
    const actsForAccounts = botItemPeopleOfChat(runtime, chatId)
    const parentItemId = botRequestRecord(runtime.getOrchestrationDb(), messageId)?.senderItem
    const outcome = await store.add(
      {
        ...fields,
        ...(parentItemId ? { lineage: { ...fields.lineage, parentItemId } } : {}),
        uid,
        ownerBotId: target.id,
        chatId,
        source: runtime.botItems.chatSource(
          target,
          chatId,
          (id) => runtime.botItems.chatRootOf(id),
          title
        ),
        madeBy: { botId: writer.bot.id, chatId: writer.actor.chatId },
        actsForAccounts
      },
      writer.actor
    )
    publish?.()
    return await withAdvice(writeResult(context, outcome, writer))
  } finally {
    sent.nudge()
  }
}

/** The thread, issue or pull request the calling turn's work started in, so its result goes back
 *  there, and whom the turn acts for when that is firm, so a close keeps whom the item was added
 *  for; neither when the turn can't be read, which never stops the add. */
async function turnStart(
  context: RpcContext,
  writer: Pick<BotItemWriter, 'sessionId' | 'actor'>
): Promise<{ startedIn: string | null; actsFor: BotRequestAsker[] | null }> {
  try {
    const { place, actsFor } = await readBotTurnStart(
      context.runtime,
      context.runtime.getOrchestrationDb(),
      writer.sessionId,
      writer.actor.chatId
    )
    return { startedIn: place?.url ?? null, actsFor: actsFor && keptAskers(actsFor) }
  } catch (error) {
    // A newest turn only the whole conversation's sends could place: neither, as designed.
    if (!(error instanceof Error && error.name === 'JournalWindowNotIndexed')) {
      console.warn('[bots] could not read where an item started', error)
    }
    return { startedIn: null, actsFor: null }
  }
}

/** The typed links plus the origin's, unless one names the same page (a Slack link may add
 *  `?thread_ts=`). */
function withOrigin(typed: BotItemLinkInput[], url: string): BotItemLinkInput[] {
  const origin = parseItemLink(url)
  const key = (link: BotItemLinkInput) =>
    `${link.kind}:${link.kind === 'url' ? link.ref.split(/[?#]/)[0] : link.ref}`
  // An add already at the link limit keeps its own links: the origin is guidance, never a refusal.
  const full = typed.length >= BOT_ITEM_LIMITS.links
  return full || typed.some((link) => key(link) === key(origin)) ? typed : [...typed, origin]
}
