import type { BotId, ConversationId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import {
  defaultPrivateCopilotConfig,
  type PrivateCopilotConversationConfig,
  type PrivateCopilotTask
} from '../../../shared/conversations/private-copilot'
import { PrivateCopilotEvaluation } from './private-copilot-evaluation'
import type { ActiveAccountState } from './private-copilot-account'
import type { ActiveConversationMembership } from './private-copilot-guards'
export type { PrivateCopilotServicePorts } from './private-copilot-account'
import {
  cancelPrivateTaskAction,
  delegatePrivateTaskAction,
  savePrivateTaskAction,
  type PrivateCopilotActionContext,
  type PrivateCopilotMutationResult
} from './private-copilot-task-actions'

export type {
  PrivateCopilotDelegatePort,
  PrivateCopilotMutationResult,
  PrivateCopilotPrivateItemsPort
} from './private-copilot-task-actions'

export class GroupPrivateCopilotService extends PrivateCopilotEvaluation {
  setConfig(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    enabled?: boolean
    paused?: boolean
    preferredBotId?: BotId | null
  }): PrivateCopilotMutationResult<{ config: PrivateCopilotConversationConfig }> {
    const access = this.requireActiveConversation(args.conversationId, args.expectedAccountId)
    if (!access.ok) {
      return access
    }
    const { current, membership } = access
    const existing =
      current.store.getConfig(args.conversationId) ??
      defaultPrivateCopilotConfig(args.conversationId)
    const nextEnabled = args.enabled ?? existing.enabled
    const nextPaused = nextEnabled ? (args.paused ?? existing.paused) : false
    const turningOn = !existing.enabled && nextEnabled
    const nowMs = this.now()
    const nextConfig: PrivateCopilotConversationConfig = {
      conversationId: args.conversationId,
      enabled: nextEnabled,
      paused: nextPaused,
      preferredBotId:
        args.preferredBotId !== undefined ? args.preferredBotId : existing.preferredBotId,
      enabledAtSequence: turningOn ? membership.latestSequence : existing.enabledAtSequence,
      enabledAtMs: turningOn ? nowMs : existing.enabledAtMs,
      updatedAtMs: nowMs
    }
    if ((existing.enabled && !nextEnabled) || (!existing.paused && nextPaused)) {
      this.bursts.clearConversation(args.conversationId)
      this.fences.fenceConversation(args.conversationId)
    }
    if (turningOn || (existing.paused && !nextPaused)) {
      this.fences.limitStates.delete(args.conversationId)
    }
    current.store.upsertConfig(nextConfig)
    this.emit([args.conversationId])
    return { ok: true, config: nextConfig }
  }

  dismissSuggestion(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    suggestionId: string
  }): PrivateCopilotMutationResult<{ dismissed: boolean }> {
    const access = this.requireActiveConversation(args.conversationId, args.expectedAccountId)
    if (!access.ok) {
      return access
    }
    const updated = access.current.store.updateSuggestionStatus(
      args.conversationId,
      args.suggestionId,
      'dismissed',
      this.now()
    )
    if (updated) {
      this.emit([args.conversationId])
    }
    return { ok: true, dismissed: updated }
  }

  dismissAllSuggestions(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
  }): PrivateCopilotMutationResult<{ dismissedCount: number }> {
    const access = this.requireActiveConversation(args.conversationId, args.expectedAccountId)
    if (!access.ok) {
      return access
    }
    const dismissedCount = access.current.store.dismissAllPendingSuggestions(
      args.conversationId,
      this.now()
    )
    if (dismissedCount > 0) {
      this.emit([args.conversationId])
    }
    return { ok: true, dismissedCount }
  }

  async savePrivateTask(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    suggestionId: string
    title?: string
    scope?: string
    botId?: BotId
  }): Promise<PrivateCopilotMutationResult<{ task: PrivateCopilotTask }>> {
    const ctx = this.actionContext(args.conversationId, args.expectedAccountId)
    return ctx.ok ? savePrivateTaskAction(ctx.value, args) : ctx
  }

  async delegatePrivateTask(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    suggestionId: string
    targetBotId: BotId
    scope: string
    activeModel?: string | null
  }): Promise<PrivateCopilotMutationResult<{ task: PrivateCopilotTask }>> {
    const ctx = this.actionContext(args.conversationId, args.expectedAccountId)
    return ctx.ok ? delegatePrivateTaskAction(ctx.value, args) : ctx
  }

  async cancelPrivateTask(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    taskId: string
    reason?: string
  }): Promise<PrivateCopilotMutationResult<{ canceled: boolean }>> {
    const ctx = this.actionContext(args.conversationId, args.expectedAccountId)
    return ctx.ok ? cancelPrivateTaskAction(ctx.value, args) : ctx
  }

  markNotificationsRead(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
  }): PrivateCopilotMutationResult<{ updated: boolean }> {
    const access = this.requireActiveConversation(args.conversationId, args.expectedAccountId)
    if (!access.ok) {
      return access
    }
    const updated = access.current.store.markNotificationsRead(args.conversationId, this.now())
    if (updated) {
      this.emit([args.conversationId])
    }
    return { ok: true, updated }
  }

  activeEvaluationCount(conversationId?: ConversationId): number {
    return conversationId
      ? this.fences.inFlightForConversation(conversationId)
      : this.fences.totalInFlight()
  }

  private actionContext(
    conversationId: ConversationId,
    expectedAccountId?: AccountId
  ): { ok: true; value: PrivateCopilotActionContext } | { ok: false; error: string } {
    const access = this.requireActiveConversation(conversationId, expectedAccountId)
    if (!access.ok) {
      return access
    }
    const { current, membership } = access
    const expectedConvEpoch = this.fences.conversationEpochOf(conversationId)
    return {
      ok: true,
      value: {
        accountId: current.accountId,
        store: current.store,
        membership,
        listLocalBots: this.ports.listLocalBots,
        privateItems: this.ports.privateItems,
        delegatePort: this.ports.delegatePort,
        isWriteFenceValid: () =>
          this.isWriteFenceValid(
            current.accountId,
            conversationId,
            current.accountEpoch,
            expectedConvEpoch,
            false
          ),
        now: this.now,
        emit: (id) => this.emit([id])
      }
    }
  }

  private requireActiveConversation(
    conversationId: ConversationId,
    expectedAccountId?: AccountId
  ):
    | { ok: true; current: ActiveAccountState; membership: ActiveConversationMembership }
    | { ok: false; error: string } {
    const current = this.state
    if (!current || (expectedAccountId && current.accountId !== expectedAccountId)) {
      return { ok: false, error: 'The signed-in account changed. Open the conversation again.' }
    }
    const membership = this.isActiveMember(
      this.ports.chatSnapshot(),
      current.accountId,
      conversationId
    )
    if (!membership) {
      this.revokeConversationAccess(current, conversationId)
      return { ok: false, error: 'This conversation is no longer available.' }
    }
    return { ok: true, current, membership }
  }
}
