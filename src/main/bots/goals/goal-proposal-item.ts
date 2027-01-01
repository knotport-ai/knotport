// The item that carries a presented proposal: a Needs you question the owner answers there or on the
// proposal itself. The proposal names its item; the item knows nothing of proposals.
import { randomUUID } from 'node:crypto'
import {
  formatBotItemNumber,
  isOpenBotItemStatus,
  type BotItemActor
} from '../../../shared/bots/bot-items'
import { BOT_ITEM_ASK_LIMITS, type BotItemAsk } from '../../../shared/bots/bot-item-ask'
import { OWN_GOAL_HOURS } from '../../../shared/attention/quiet-hours'
import { GOAL_ANSWERS } from '../../../shared/bots/bot-goal-answers'
import type { GoalProposalResponse } from '../../../shared/bots/bot-goals'
import type { Bot } from '../../../shared/bot-types'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { botHomeMailSession } from '../bot-mail-chat'
import { runtimeBotOwnerNotice } from '../bot-could-not-finish'
import { dismissBotItemQuestionNotice, notifyBotItemQuestion } from '../bot-item-question-notice'
import type { BotItemOwnerActor } from '../bot-items-input'
import type { BotItemRecord } from '../bot-items-schema'
import { GOAL_CLOSE_NOTES, keptNote } from './goal-close-notes'
import { cannotStart, executorOf } from './goal-executor'
import { noteOnItem } from './goal-item-note'
import { itemLinksOf } from './goal-open-item'
import type { StoredGoalProposal } from './goal-proposal-row'

/** The answer a reply on the item picked. Only the answers' own words count, or an accept as an
 *  earlier Knotport wrote it, with the ask after it. Anything else is null: the owner is talking to the
 *  bot, and nothing they did not say yes to may start. */
export function goalResponseOfReply(text: string): GoalProposalResponse | null {
  const said = text.trim()
  if (said === GOAL_ANSWERS.not_now) {
    return 'not_now'
  }
  if (said === GOAL_ANSWERS.less_like_this) {
    return 'less_like_this'
  }
  const accepts = [GOAL_ANSWERS.accept, GOAL_ANSWERS.auto_draft_next]
  return accepts.some((words) => said === words || said.startsWith(`${words}: `)) ? 'accept' : null
}

/** What was prepared for it, for whoever opens its item. */
export function preparedContext(proposal: StoredGoalProposal): string {
  const drafted =
    proposal.prepState === 'ready'
      ? [
          proposal.prUrl
            ? `A draft pull request is ready: ${proposal.prUrl}`
            : proposal.blastRadius.where.kind === 'repo' && proposal.blastRadius.where.branch
              ? `A draft is ready on the branch ${proposal.blastRadius.where.branch}.`
              : 'A draft is ready.',
          proposal.preparedText ?? ''
        ]
      : proposal.prepState === 'failed'
        ? ['No draft could be prepared for this one.']
        : []
  return drafted.filter(Boolean).join('\n\n')
}

export function goalProposalAsk(proposal: StoredGoalProposal): BotItemAsk {
  const context = preparedContext(proposal)
  return {
    ...(context ? { context } : {}),
    intent: 'decision',
    questions: [
      {
        // The item already has the title for its name and the ask for its description.
        prompt: (proposal.why.trim() || proposal.ask).slice(0, BOT_ITEM_ASK_LIMITS.prompt),
        options: [
          { label: GOAL_ANSWERS.accept },
          { label: GOAL_ANSWERS.not_now },
          { label: GOAL_ANSWERS.less_like_this }
        ],
        recommended: 0
      }
    ]
  }
}

/** Makes the item and asks on it, under the id reserved for it: done twice, it changes nothing. It is the
 *  item of the bot that starts on it once its owner says yes, from the first. False when that bot can't
 *  now, so nothing asks for what nobody could start. */
export async function carryProposal(
  runtime: KnotportRuntimeService,
  proposal: StoredGoalProposal
): Promise<boolean> {
  const uid = proposal.itemUid
  if (!uid) {
    throw new Error('goal_proposal_not_reserved')
  }
  const items = runtime.botItems.store()
  let item = await items.get(uid)
  const bots = runtime.bots.list()
  const bot = executorOf(proposal, bots)
  if (!bot || (!item && cannotStart(proposal, bots))) {
    return false
  }
  const chatId = item?.chatId ?? runtime.botItems.chatRootOf(await botHomeMailSession(runtime, bot))
  const actor: Extract<BotItemActor, { kind: 'bot' }> = { kind: 'bot', botId: bot.id, chatId }
  if (!item) {
    await items.add(
      {
        uid,
        ownerBotId: bot.id,
        chatId,
        source: { kind: 'home', title: 'Home Chat' },
        title: proposal.title,
        description: proposal.ask,
        status: 'planned',
        links: []
      },
      actor
    )
    item = await items.get(uid)
  }
  if (item && item.questionEvent === null && item.status === 'planned') {
    await items.set(
      uid,
      { status: 'needs_you', ask: goalProposalAsk(proposal), intent: 'decision' },
      actor
    )
  }
  const carried = await items.get(uid)
  if (carried) {
    runtime.botItems.numbers.saw(carried.number)
    runtime.botItems.changed([carried])
  }
  return true
}

/** The one alert a digest or an urgent proposal may send. False when it could neither go out nor be put
 *  away, and is to be tried again; true also when there is nothing or nobody to tell. */
export async function alertProposal(
  runtime: KnotportRuntimeService,
  proposal: StoredGoalProposal
): Promise<boolean> {
  const items = runtime.botItems.store()
  const record = proposal.itemUid ? await items.get(proposal.itemUid) : null
  if (record?.status !== 'needs_you') {
    return true
  }
  const [view] = await runtime.botItems.views([record])
  const bot = runtime.bots.list().find(({ id }) => id === record.ownerBotId)
  if (!view || !bot) {
    return true
  }
  const goal = await runtime.goals.goal(proposal.goalId)
  const { expiresAt } = proposal
  const { tellBy } = runtime.attention?.goalHours ?? OWN_GOAL_HOURS
  const fate = await notifyBotItemQuestion(
    runtimeBotOwnerNotice(runtime),
    bot,
    view,
    await items.events(record.uid, 0, 200),
    {
      ...(expiresAt === null ? {} : { deadlineAt: expiresAt }),
      ...(expiresAt === null || !goal
        ? {}
        : { tellBy: tellBy(goal.cadence, Date.now(), expiresAt, 'questions') }),
      ownerAsked: proposal.urgency === 'urgent' && goal?.cadence.urgentDuringQuiet === true
    }
  )
  return fate !== 'failed'
}

/** Once its owner says yes, the item that carried a proposal is what it is worked under: found again by
 *  what it is about, and told when that is merged or closed. */
export async function linkStartedCarrier(
  runtime: KnotportRuntimeService,
  item: Pick<BotItemRecord, 'uid' | 'ownerBotId' | 'chatId'>,
  proposal: Pick<StoredGoalProposal, 'links' | 'othersLinks' | 'linksWeak'>
): Promise<void> {
  const about = itemLinksOf(proposal)
  if (about.length === 0) {
    return
  }
  try {
    await runtime.botItems
      .store()
      .link(item.uid, about, { kind: 'bot', botId: item.ownerBotId, chatId: item.chatId })
  } catch (error) {
    console.warn('[goals] an accepted proposal’s item could not be linked', error)
  }
}

/** Its owner passed on it, so its item goes too, whatever was said on it before. */
export async function declineProposalItem(
  runtime: KnotportRuntimeService,
  { itemUid }: Pick<StoredGoalProposal, 'itemUid'>,
  actor?: BotItemOwnerActor
): Promise<void> {
  const items = runtime.botItems.store()
  const item = itemUid ? await items.get(itemUid) : null
  if (!item) {
    return
  }
  dismissBotItemQuestionNotice(item.uid, undefined, (id) => runtime.dismissMobileNotification?.(id))
  if (actor) {
    await items.ownerDismiss([item.uid], actor)
  }
  const left = await items.get(item.uid)
  if (left && isOpenBotItemStatus(left.status)) {
    await items.close(item.uid, 'canceled', GOAL_CLOSE_NOTES.declined, {
      kind: 'bot',
      botId: item.ownerBotId,
      chatId: item.chatId
    })
  }
  runtime.botItems.changed([item])
}

/** Closes the item of a proposal that ended without its owner's word, telling nobody. One its owner did
 *  anything on is theirs: it stays, and says what happened. */
export async function closeProposalItem(
  runtime: KnotportRuntimeService,
  proposal: Pick<StoredGoalProposal, 'id' | 'itemUid'>,
  because: 'expired' | 'withdrawn',
  /** The bot's own reason, after Knotport's. */
  reason?: string
): Promise<void> {
  const { itemUid } = proposal
  if (itemUid === null) {
    return
  }
  const items = runtime.botItems.store()
  const note = [GOAL_CLOSE_NOTES[because], reason ? redactSecretLike(reason) : '']
    .filter(Boolean)
    .join(' ')
  const end = await items.closeUntouched(itemUid, null, note)
  if (end === 'gone') {
    return
  }
  if (end === 'kept') {
    const item = await items.getStatus(itemUid)
    // While it still asks, what it asks for is not there any more.
    if (item === 'needs_you') {
      await noteOnItem(runtime, proposal, keptNote(note))
    }
    return
  }
  dismissBotItemQuestionNotice(itemUid, undefined, (id) => runtime.dismissMobileNotification?.(id))
  const item = await items.get(itemUid)
  runtime.botItems.changed(item ? [item] : [])
}

/** An item the bot keeps for later, the one thing "item_manage" does unasked. */
export async function addPlannedItem(
  runtime: KnotportRuntimeService,
  bot: Bot,
  about: { title: string; description: string }
): Promise<string> {
  const chatId = runtime.botItems.chatRootOf(await botHomeMailSession(runtime, bot))
  const uid = randomUUID()
  const items = runtime.botItems.store()
  await items.add(
    {
      uid,
      ownerBotId: bot.id,
      chatId,
      source: { kind: 'home', title: 'Home Chat' },
      ...about,
      status: 'planned',
      links: []
    },
    { kind: 'bot', botId: bot.id, chatId }
  )
  const item = await items.get(uid)
  if (item) {
    runtime.botItems.changed([item])
  }
  return item ? formatBotItemNumber(item.number) : ''
}
