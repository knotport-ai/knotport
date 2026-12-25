// What the owner does with a bot's goals, through its host. Each failure is said once, as a toast.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { callBotRpc, type BotRef } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import type { GoalPatch, GoalProposalResponse } from '../../../../../shared/bots/bot-goals'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { botItemSnoozePresets } from '../../../../../shared/bots/bot-item-snooze'
import { snoozeBotItems } from '../items/bot-item-bulk-writes'
import { showBotPanelView } from '../use-bot-panel-memory'
import { useAppStore } from '@/store'

async function said(work: Promise<unknown>, failure: string): Promise<boolean> {
  try {
    await work
    return true
  } catch (error) {
    console.error(failure, error)
    toast.error(failure)
    return false
  }
}

const changeFailed = (): string =>
  translate('bots.goals.changeFailed', 'Could not change that goal. Try again.')

export function updateGoal(bot: Bot, goalId: string, patch: GoalPatch): Promise<boolean> {
  return said(
    callBotRpc(bot, 'bots.goals.update', { botId: bot.id, goalId, patch }),
    changeFailed()
  )
}

export function endGoal(bot: Bot, goalId: string): Promise<boolean> {
  return said(callBotRpc(bot, 'bots.goals.archive', { botId: bot.id, goalId }), changeFailed())
}

export function enableSuggestedGoal(bot: Bot, suggestionId: string): Promise<boolean> {
  return said(
    callBotRpc(bot, 'bots.goals.confirm', { botId: bot.id, suggestionId }),
    translate('bots.goals.enableFailed', 'Could not turn on that goal. Try again.')
  )
}

export function dismissSuggestedGoal(bot: Bot, suggestionId: string): Promise<boolean> {
  return said(
    callBotRpc(bot, 'bots.goals.dismissSuggestion', { botId: bot.id, suggestionId }),
    changeFailed()
  )
}

/** `allowDrafts`: the owner also said yes to this goal preparing drafts from now on. */
export function respondToProposal(
  bot: Bot,
  proposalId: string,
  response: GoalProposalResponse,
  allowDrafts = false
): Promise<boolean> {
  return said(
    callBotRpc(bot, 'bots.proposals.respond', {
      botId: bot.id,
      proposalId,
      response,
      ...(allowDrafts ? { allowDrafts } : {})
    }),
    translate('bots.goals.answerFailed', 'Could not send that answer. Try again.')
  )
}

/** When one click puts a proposal off to: tomorrow morning. */
export const proposalSnoozeUntil = (now: number): number | undefined =>
  botItemSnoozePresets(now).find(({ id }) => id === 'tomorrow')?.at

/** Snoozes the item that carries a proposal, as its Snooze in Items does. */
export function snoozeProposal(
  bot: Bot,
  { itemUid, item }: Pick<GoalProposalView, 'itemUid' | 'item'>
): Promise<boolean> {
  const until = proposalSnoozeUntil(Date.now())
  return itemUid && item && until !== undefined
    ? said(
        snoozeBotItems(bot, [{ uid: itemUid, othersLastEventId: item.othersLastEventId }], until),
        translate('bots.goals.snoozeFailed', 'Could not snooze that. Try again.')
      )
    : Promise.resolve(false)
}

/** Whether the host began suggesting goals; false while it has no room, or no model can run. */
export async function askForGoalSuggestions(bot: BotRef): Promise<boolean> {
  try {
    const { started } = await callBotRpc<{ started: boolean }>(
      bot,
      'bots.goals.refreshSuggestions',
      { botId: bot.id }
    )
    return started
  } catch {
    return false
  }
}

export function openBotGoals(botId: string): void {
  const { setRightSidebarTab, setRightSidebarOpen } = useAppStore.getState()
  showBotPanelView(botId, 'goals')
  setRightSidebarTab('bot-activity')
  setRightSidebarOpen(true)
}

/** Puts the request in the bot's Home message box, unsent: the owner may add to it, and the bot
 *  answers with a goal to confirm. */
export function makeItemOngoingGoal(
  bot: Bot,
  item: Pick<BotItem, 'number' | 'title'>
): Promise<boolean> {
  return openBotHomeTab(bot, {
    draft: translate(
      'bots.goals.fromItemDraft',
      'Make #{{number}} “{{title}}” an ongoing goal: keep watching for the same kind of thing and bring me proposals.',
      { number: item.number, title: item.title }
    )
  })
}
