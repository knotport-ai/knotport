// Epoch and abort-controller fencing for Group/People Private Copilot.
// Guarantees immediate cancellation of in-flight evaluations on leave, revoke, pause, disable, or account switch.
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type {
  PrivateCopilotConversationSnapshot,
  PrivateCopilotLimitState
} from '../../../shared/conversations/private-copilot'
import { defaultPrivateCopilotConfig } from '../../../shared/conversations/private-copilot'
import type { PrivateCopilotLimits } from './private-copilot-guards'
import { PrivateCopilotRateWindow } from './private-copilot-guards'
import type { PrivateCopilotStore } from './private-copilot-store'

export type InFlightEvaluation = {
  id: string
  conversationId: ConversationId
  abort: AbortController
}

export class PrivateCopilotFenceController {
  readonly rateWindow = new PrivateCopilotRateWindow()
  readonly limitStates = new Map<string, PrivateCopilotLimitState>()
  private readonly conversationEpochs = new Map<string, number>()
  private readonly inFlight = new Map<string, InFlightEvaluation>()
  private accountEpochValue = 0

  get accountEpoch(): number {
    return this.accountEpochValue
  }

  conversationEpochOf(conversationId: ConversationId): number {
    return this.conversationEpochs.get(conversationId) ?? 0
  }

  totalInFlight(): number {
    return this.inFlight.size
  }

  inFlightForConversation(conversationId: ConversationId): number {
    let count = 0
    for (const item of this.inFlight.values()) {
      if (item.conversationId === conversationId) {
        count += 1
      }
    }
    return count
  }

  track(entry: InFlightEvaluation): void {
    this.inFlight.set(entry.id, entry)
  }

  release(evalId: string): void {
    this.inFlight.delete(evalId)
  }

  fenceConversation(conversationId: ConversationId): void {
    this.conversationEpochs.set(conversationId, this.conversationEpochOf(conversationId) + 1)
    for (const item of this.inFlight.values()) {
      if (item.conversationId === conversationId) {
        item.abort.abort()
      }
    }
  }

  resetForAccountSwitch(): void {
    this.accountEpochValue += 1
    for (const item of this.inFlight.values()) {
      item.abort.abort()
    }
    this.inFlight.clear()
    this.conversationEpochs.clear()
    this.limitStates.clear()
    this.rateWindow.clear()
  }

  buildConversationSnapshot(args: {
    accountId: AccountId
    store: PrivateCopilotStore
    conversationId: ConversationId
    dayKey: string
    limits: PrivateCopilotLimits
  }): PrivateCopilotConversationSnapshot {
    const config =
      args.store.getConfig(args.conversationId) ?? defaultPrivateCopilotConfig(args.conversationId)
    const spend = args.store.getDailySpend(args.dayKey, args.conversationId)
    const limitState: PrivateCopilotLimitState =
      spend.spentMicroUsd >= args.limits.dailyCostCapMicroUsdPerConversation
        ? 'cost_capped'
        : (this.limitStates.get(args.conversationId) ?? 'ok')
    return {
      accountId: args.accountId,
      conversationId: args.conversationId,
      config,
      suggestions: args.store.listSuggestions(args.conversationId),
      tasks: args.store.listTasks(args.conversationId),
      notifications: args.store.listNotifications(args.conversationId),
      activeEvaluations: this.inFlightForConversation(args.conversationId),
      limitState,
      dailySpentMicroUsd: spend.spentMicroUsd,
      dailyCostCapMicroUsd: args.limits.dailyCostCapMicroUsdPerConversation
    }
  }
}
