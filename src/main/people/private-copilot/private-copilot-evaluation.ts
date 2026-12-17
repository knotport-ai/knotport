import { randomUUID } from 'node:crypto'
import type {
  ChatSnapshot,
  ConversationId,
  MessageView
} from '../../../shared/conversations/chat-view'
import { canonicalSourceMessageKey } from '../../../shared/conversations/private-copilot'
import { executePrivateCopilotEvaluation } from './private-copilot-evaluation-runner'
import {
  shouldEvaluateIncomingMessage,
  type PrivateCopilotTriggerKind
} from './private-copilot-evaluator'
import { isMessageAfterOptInWatermark } from './private-copilot-guards'
import { utcDayKey } from './private-copilot-store'
import { PrivateCopilotAccount, type ActiveAccountState } from './private-copilot-account'

export class PrivateCopilotEvaluation extends PrivateCopilotAccount {
  protected considerIncomingMessage(
    current: ActiveAccountState,
    chatSnap: ChatSnapshot,
    message: MessageView
  ): void {
    const config = current.store.getConfig(message.conversationId)
    if (!config || !config.enabled || config.paused) {
      return
    }
    const membership = this.isActiveMember(chatSnap, current.accountId, message.conversationId)
    if (!membership) {
      this.revokeConversationAccess(current, message.conversationId)
      return
    }
    if (
      !isMessageAfterOptInWatermark(message, config.enabledAtSequence, config.enabledAtMs) ||
      !shouldEvaluateIncomingMessage(message)
    ) {
      return
    }
    this.bursts.enqueue(message.conversationId, message)
  }

  protected flushBurst(conversationId: ConversationId, burst: readonly MessageView[]): void {
    const current = this.state
    if (!current || this.closed || burst.length === 0) {
      return
    }
    const config = current.store.getConfig(conversationId)
    if (!config || !config.enabled || config.paused) {
      return
    }
    const membership = this.isActiveMember(
      this.ports.chatSnapshot(),
      current.accountId,
      conversationId
    )
    if (!membership) {
      this.revokeConversationAccess(current, conversationId)
      return
    }
    const primary = burst.at(-1)!
    const triggerKind: PrivateCopilotTriggerKind =
      primary.senderId === current.accountId ? 'owner_commitment' : 'incoming'
    const nowMs = this.now()
    const dayKey = utcDayKey(nowMs)
    if (
      current.store.getDailySpend(dayKey, conversationId).evalCount >=
        this.limits.dailyMaxEvaluationsPerConversation ||
      current.store.getDailySpend(dayKey).evalCount >= this.limits.dailyMaxEvaluationsGlobal
    ) {
      this.setLimitState(conversationId, 'daily_limited')
      return
    }
    if (
      this.fences.totalInFlight() >= this.limits.maxConcurrentGlobal ||
      this.fences.inFlightForConversation(conversationId) >=
        this.limits.maxConcurrentPerConversation
    ) {
      this.setLimitState(conversationId, 'concurrency_limited')
      return
    }
    if (!this.fences.rateWindow.canAdmit(conversationId, nowMs, this.limits)) {
      this.setLimitState(conversationId, 'rate_limited')
      return
    }
    const sourceMessageKey = canonicalSourceMessageKey(primary)
    const primaryClaimed = current.store.claimMessage({
      conversationId,
      sourceMessageKey,
      serverId: primary.serverId,
      clientId: primary.clientId,
      serverSeq: primary.serverSeq,
      nowMs
    })
    if (!primaryClaimed) {
      return
    }
    for (const extra of burst) {
      if (extra !== primary) {
        const extraKey = canonicalSourceMessageKey(extra)
        if (
          current.store.claimMessage({
            conversationId,
            sourceMessageKey: extraKey,
            serverId: extra.serverId,
            clientId: extra.clientId,
            serverSeq: extra.serverSeq,
            nowMs
          })
        ) {
          current.store.markMessageOutcome(conversationId, extraKey, 'skipped')
        }
      }
    }
    this.fences.rateWindow.record(conversationId, nowMs)
    this.fences.limitStates.set(conversationId, 'ok')
    const abort = new AbortController()
    const evalId = randomUUID()
    const expectedAccountEpoch = current.accountEpoch
    const expectedConvEpoch = this.fences.conversationEpochOf(conversationId)
    this.fences.track({ id: evalId, conversationId, abort })
    this.emit([conversationId])
    void executePrivateCopilotEvaluation({
      accountId: current.accountId,
      store: current.store,
      membership,
      message: primary,
      burstMessages: burst,
      triggerKind,
      preferredBotId: config.preferredBotId,
      sourceMessageKey,
      signal: abort.signal,
      evaluator: this.ports.evaluator,
      readRecentMessages: this.ports.readRecentMessages,
      readConversationMemory: this.ports.readConversationMemory,
      readOwnerMemory: this.ports.readOwnerMemory,
      isStillValid: () =>
        !abort.signal.aborted &&
        this.isWriteFenceValid(
          current.accountId,
          conversationId,
          expectedAccountEpoch,
          expectedConvEpoch,
          true
        ),
      now: this.now
    }).finally(() => {
      this.fences.release(evalId)
      if (this.state === current && this.fences.accountEpoch === expectedAccountEpoch) {
        this.emit([conversationId])
      }
    })
  }
}
