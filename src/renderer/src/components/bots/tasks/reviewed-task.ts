import { translate } from '@/i18n/i18n'
import type { Bot } from '../../../../../shared/bot-types'
import { callBotRpc } from '@/lib/bot-hosts'
import { isBotSingleSession } from '../../../../../shared/bots/chief-of-staff-policy'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { BotIdSchema, type ConversationId } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { PrivateCopilotTask } from '../../../../../shared/conversations/private-copilot'
import { sliceAtCodeUnitLimit } from '../../../../../shared/text/surrogate-safe-text-slice'

export function canDelegateTask(bot: Bot): boolean {
  return bot.hostId === 'local' && !bot.shareViewer && !bot.paused && !isBotSingleSession(bot)
}

export function taskMessage(scope: string): string {
  return `Prepare this follow-up for my review. Do not send anything externally.\n${scope.trim()}`
}

type ReviewedTask = {
  ownerSessionId: string
  intentId: string
  reviewedScopeVersion: number
  target: Bot
  scope: string
  activeModel: string | null
}

/** Only confirmed scope belongs in the request. The host resolves the target Bot's launch. */
export async function delegateReviewedTask({
  ownerSessionId,
  intentId,
  reviewedScopeVersion,
  target,
  scope,
  activeModel
}: ReviewedTask): Promise<{ item: BotItem }> {
  if (!canDelegateTask(target) || !scope.trim() || !ownerSessionId.trim()) {
    throw new Error(
      translate('bots.tasks.reviewFirst', 'Choose an available Bot and review the task first.')
    )
  }
  return callBotRpc<{ item: BotItem }>(target, 'bots.items.add', {
    callerSessionId: ownerSessionId,
    forBot: target.id,
    chat: 'new',
    listeningModel: activeModel,
    listeningReview: { intentId, reviewedScopeVersion },
    status: 'working',
    title: sliceAtCodeUnitLimit(scope.trim().replace(/\s+/g, ' '), 120),
    description: taskMessage(scope),
    doneMeans:
      'Reply to the requesting chat with a brief, conversational takeaway and any decision I need to review. Keep execution steps in this thread and Items. Do not send anything externally.'
  })
}

export type PrivateConversationDelegationRequest = {
  accountId: AccountId
  conversationId: ConversationId
  suggestionId: string
  target: Bot
  scope: string
  activeModel?: string | null
}

/**
 * Unified native Delegate for Group/People Private Copilot.
 * Validates the target Bot identically to Audio Listening, sends only the owner-confirmed
 * scope to the account-isolated desktop delegate IPC, and never writes into the chat composer.
 */
export async function delegatePrivateConversationTask({
  accountId,
  conversationId,
  suggestionId,
  target,
  scope,
  activeModel = null
}: PrivateConversationDelegationRequest): Promise<{ task: PrivateCopilotTask }> {
  const trimmedScope = scope.trim()
  if (!canDelegateTask(target) || !trimmedScope || !suggestionId.trim()) {
    throw new Error(
      translate('bots.tasks.reviewFirst', 'Choose an available Bot and review the task first.')
    )
  }
  const delegate = window.api?.chat?.privateCopilotDelegateTask
  if (!delegate) {
    throw new Error(
      translate(
        'privateCopilot.delegationUnavailable',
        'Private Copilot delegation is unavailable.'
      )
    )
  }
  const result = await delegate({
    expectedAccountId: accountId,
    conversationId,
    suggestionId,
    targetBotId: BotIdSchema.parse(target.id),
    scope: trimmedScope,
    activeModel
  })
  if (!result.ok) {
    throw new Error(result.error)
  }
  return { task: result.task }
}
