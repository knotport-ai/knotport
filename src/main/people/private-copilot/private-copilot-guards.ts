// Membership access checks, rate-limit sliding window, and budget limit guards for Private Copilot.
import type {
  ChatSnapshot,
  ConversationId,
  MessageView
} from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { PrivateCopilotConversationKind } from '../../../shared/conversations/private-copilot'

export type PrivateCopilotLimits = {
  /** Max evaluations allowed per conversation within `rateWindowMs`. */
  maxEvaluationsPerWindowPerConversation: number
  /** Max evaluations allowed across the account within `rateWindowMs`. */
  maxEvaluationsPerWindowGlobal: number
  rateWindowMs: number
  /** Max simultaneous in-flight evaluations per conversation. */
  maxConcurrentPerConversation: number
  /** Max simultaneous in-flight evaluations across the account. */
  maxConcurrentGlobal: number
  /** Non-monetary anti-runaway daily evaluation cap per conversation. */
  dailyMaxEvaluationsPerConversation: number
  /** Non-monetary anti-runaway daily evaluation cap across the account. */
  dailyMaxEvaluationsGlobal: number
}

export const DEFAULT_PRIVATE_COPILOT_LIMITS: PrivateCopilotLimits = {
  maxEvaluationsPerWindowPerConversation: 6,
  maxEvaluationsPerWindowGlobal: 18,
  rateWindowMs: 60_000,
  maxConcurrentPerConversation: 1,
  maxConcurrentGlobal: 2,
  dailyMaxEvaluationsPerConversation: 300,
  dailyMaxEvaluationsGlobal: 1_200
}

export type ActiveConversationMembership = {
  conversationId: ConversationId
  kind: PrivateCopilotConversationKind
  title: string
  latestSequence: number
  resolveSenderName: (senderId: AccountId) => string
}

/**
 * Verifies live against the current `ChatSnapshot` that `accountId` still has active access
 * to `conversationId` (active group member in an open group, or active 1:1 DM peer).
 */
export function resolveActiveConversationMembership(
  snapshot: ChatSnapshot | null | undefined,
  accountId: AccountId,
  conversationId: ConversationId,
  resolveContactName?: (accountId: AccountId) => string | null
): ActiveConversationMembership | null {
  if (!snapshot || snapshot.status !== 'ready' || snapshot.accountId !== accountId) {
    return null
  }
  const group = snapshot.groups?.find((entry) => entry.id === conversationId)
  if (group) {
    if (group.closedAt !== null) {
      return null
    }
    const isActiveMember = group.members.some(
      (member) => member.accountId === accountId && member.membershipState === 'active'
    )
    if (!isActiveMember) {
      return null
    }
    return {
      conversationId,
      kind: 'group',
      title: group.title,
      latestSequence: group.latestSequence,
      resolveSenderName: (senderId) =>
        group.members.find((member) => member.accountId === senderId)?.displayName ||
        resolveContactName?.(senderId) ||
        senderId
    }
  }
  const direct = Object.values(snapshot.conversationsByPeer).find(
    (entry) => entry?.id === conversationId
  )
  if (!direct || !direct.peerActive) {
    return null
  }
  const peerLabel = resolveContactName?.(direct.peerAccountId) || direct.peerAccountId
  return {
    conversationId,
    kind: 'direct',
    title: peerLabel,
    latestSequence: direct.latestSequence,
    resolveSenderName: (senderId) =>
      senderId === direct.peerAccountId ? peerLabel : resolveContactName?.(senderId) || senderId
  }
}

export function isMessageAfterOptInWatermark(
  message: Pick<MessageView, 'serverSeq' | 'createdAt'>,
  enabledAtSequence: number,
  enabledAtMs: number | null
): boolean {
  if (message.serverSeq !== null) {
    return message.serverSeq > enabledAtSequence
  }
  if (enabledAtMs === null) {
    return false
  }
  const createdMs = Date.parse(message.createdAt)
  return Number.isFinite(createdMs) && createdMs >= enabledAtMs
}

export class PrivateCopilotRateWindow {
  private readonly perConversation = new Map<string, number[]>()
  private globalTimestamps: number[] = []

  canAdmit(
    conversationId: ConversationId,
    nowMs: number,
    limits: PrivateCopilotLimits
  ): boolean {
    const cutoff = nowMs - limits.rateWindowMs
    this.globalTimestamps = this.globalTimestamps.filter((ts) => ts > cutoff)
    if (this.globalTimestamps.length >= limits.maxEvaluationsPerWindowGlobal) {
      return false
    }
    const conv = (this.perConversation.get(conversationId) ?? []).filter((ts) => ts > cutoff)
    this.perConversation.set(conversationId, conv)
    return conv.length < limits.maxEvaluationsPerWindowPerConversation
  }

  record(conversationId: ConversationId, nowMs: number): void {
    this.globalTimestamps.push(nowMs)
    const conv = this.perConversation.get(conversationId) ?? []
    conv.push(nowMs)
    this.perConversation.set(conversationId, conv)
  }

  clear(): void {
    this.perConversation.clear()
    this.globalTimestamps = []
  }
}
