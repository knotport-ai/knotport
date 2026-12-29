// The item that carries a presented proposal: a Needs you question the owner answers there or on the
// proposal itself. The proposal names its item; the item knows nothing of proposals.
import { randomUUID } from 'node:crypto'
import { formatBotItemNumber, type BotItemActor } from '../../../shared/bots/bot-items'
import { BOT_ITEM_ASK_LIMITS, type BotItemAsk } from '../../../shared/bots/bot-item-ask'
import { GOAL_ANSWERS } from '../../../shared/bots/bot-goal-answers'
import type { GoalProposalResponse } from '../../../shared/bots/bot-goals'
import type { Bot } from '../../../shared/bot-types'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { botHomeMailSession } from '../bot-mail-chat'
import { runtimeBotOwnerNotice } from '../bot-could-not-finish'
import { dismissBotItemQuestionNotice, notifyBotItemQuestion } from '../bot-item-question-notice'
import type { BotItemOwnerActor } from '../bot-items-input'
import type { StoredGoalProposal } from './goal-proposal-row'

export const GOAL_CLOSE_NOTES = {
  declined: 'Your owner passed on this.',
  expired: 'Nobody answered this in time.',
  withdrawn: 'This no longer applies.',
  started: 'Your owner started this from Up next.',
  ended: 'The goal this came from has ended.',
  briefed: 'Your owner sees this in the Superagent’s briefing now.'
} as const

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

/** Makes the item and asks on it, under the id reserved for it: done twice, it changes nothing. */
export async function carryProposal(
  runtime: KnotportRuntimeService,
  bot: Bot,
  proposal: StoredGoalProposal
): Promise<{ chatId: string }> {
  const uid = proposal.itemUid
  if (!uid) {
    throw new Error('goal_proposal_not_reserved')
  }
  const items = runtime.botItems.store()
  let item = await items.get(uid)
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
  return { chatId }
}

/** The one alert a digest or an urgent proposal may send. */
export async function alertProposal(
  runtime: KnotportRuntimeService,
  bot: Bot,
  proposal: StoredGoalProposal
): Promise<void> {
  const items = runtime.botItems.store()
  const record = proposal.itemUid ? await items.get(proposal.itemUid) : null
  if (record?.status !== 'needs_you') {
    return
  }
  const [view] = await runtime.botItems.views([record])
  if (view) {
    notifyBotItemQuestion(
      runtimeBotOwnerNotice(runtime),
      bot,
      view,
      await items.events(record.uid, 0, 200)
    )
  }
}

export async function answerProposalItem(
  runtime: KnotportRuntimeService,
  proposal: StoredGoalProposal,
  response: GoalProposalResponse,
  actor: BotItemOwnerActor
): Promise<void> {
  const items = runtime.botItems.store()
  const item = proposal.itemUid ? await items.get(proposal.itemUid) : null
  if (!item) {
    return
  }
  dismissBotItemQuestionNotice(item.uid, undefined, (id) => runtime.dismissMobileNotification?.(id))
  if (response === 'accept' || response === 'auto_draft_next') {
    await items.ownerComment(
      item.uid,
      // Only what they said: the ask is its bot's text, and the item has it as its description.
      GOAL_ANSWERS[response],
      actor,
      [],
      undefined,
      `goal-proposal:${proposal.id}`,
      item.questionEvent ?? undefined
    )
    runtime.botItems.changed([item])
    // The answer is stored and its mail owed; the reply never waits on the chat taking it.
    void runtime.botItems
      .sendOwedMail()
      .catch((error: unknown) => console.warn('[goals] mailing an answer failed', error))
    return
  }
  await items.ownerDismiss([item.uid], actor)
  await closeProposalItem(runtime, proposal, 'declined')
}

/** Closes the item of a proposal that ended another way, telling nobody. */
export async function closeProposalItem(
  runtime: KnotportRuntimeService,
  proposal: Pick<StoredGoalProposal, 'itemUid' | 'botId'>,
  because: keyof typeof GOAL_CLOSE_NOTES,
  /** The bot's own reason, after Knotport's. */
  reason?: string
): Promise<void> {
  const items = runtime.botItems.store()
  const item = proposal.itemUid ? await items.get(proposal.itemUid) : null
  if (!item || item.status === 'done' || item.status === 'canceled') {
    return
  }
  // Its owner did say something, and the bot has it in hand: the item goes on without the proposal.
  if (because === 'expired' && item.status !== 'needs_you') {
    return
  }
  dismissBotItemQuestionNotice(item.uid, undefined, (id) => runtime.dismissMobileNotification?.(id))
  const note = [GOAL_CLOSE_NOTES[because], reason ? redactSecretLike(reason) : '']
  await items.close(item.uid, 'canceled', note.filter(Boolean).join(' '), {
    kind: 'bot',
    botId: item.ownerBotId,
    chatId: item.chatId
  })
  runtime.botItems.changed([item])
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
