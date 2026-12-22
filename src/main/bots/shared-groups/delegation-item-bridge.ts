// Bidirectional Delegation <-> BotItem bridge for Bot-targeted delegations (Directions 1 & 2)
// and Bot-originated delegations (Direction 4 & `bot_to_bot`), keeping `item_links.kind = 'delegation'`
// and `acts_for_accounts` in sync on both sender and receiver sides without duplicating items.
import type { AccountId } from '../../../shared/conversations/people'
import type { BotId, ConversationId, DelegationId } from '../../../shared/conversations/chat-view'
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import { DiscussionItemStatus } from './delegation-item-discussion'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import {
  SharedGroupBotItemProjector,
  type SharedGroupBotItemsPort,
  type SharedGroupItemConversationKind
} from './shared-group-bot-item-projector'

export type DelegationItemBridgePorts = {
  items: SharedGroupBotItemsPort
  findItemByDelegationId: (
    delegationId: DelegationId,
    ownerBotId: BotId,
    scope: { accountId: AccountId; conversationId: ConversationId }
  ) => Promise<string | null> | string | null
  isLocalBot: (botId: BotId) => boolean
  ownerAccountId: () => AccountId | null
  resolveConversationInfo: (conversationId: ConversationId) => {
    kind: SharedGroupItemConversationKind
    title: string
  }
  resolveMemberSessionId: (conversationId: ConversationId, botId: BotId) => Promise<string>
  resolveAccountName?: (accountId: AccountId) => string | null
  resolveBotName?: (conversationId: ConversationId, botId: BotId) => string | null
}

/**
 * Projects incoming Bot-targeted delegations AND outgoing Bot-originated delegations into real
 * `BotItem` rows linked via `item_links(kind = 'delegation', ref = delegation_id)` and keeps
 * their status synchronized across every delegation state transition.
 */
export class DelegationItemBridge {
  private readonly projector: SharedGroupBotItemProjector
  private readonly discussions: DiscussionItemStatus
  private readonly itemUidByKey = new Map<string, string>()

  constructor(private readonly ports: DelegationItemBridgePorts) {
    this.projector = new SharedGroupBotItemProjector(ports.items)
    this.discussions = new DiscussionItemStatus(this.projector, ports.resolveAccountName)
  }

  private cacheKey(delegationId: DelegationId, botId: BotId): string {
    return `${delegationId}:${botId}`
  }

  private settled(key: string): void {
    this.itemUidByKey.delete(key)
    this.discussions.forget(key)
  }

  private async lookupExisting(
    delegation: DelegationSnapshot,
    botId: BotId,
    accountId: AccountId
  ): Promise<string | null> {
    const key = this.cacheKey(delegation.delegation_id, botId)
    return (
      this.itemUidByKey.get(key) ??
      (await this.ports.findItemByDelegationId(delegation.delegation_id, botId, {
        accountId,
        conversationId: delegation.conversation_id
      }))
    )
  }

  /** Handles `delegation.created` or `delegation.updated` for local sender and/or receiver Bots. */
  async syncDelegation(delegation: DelegationSnapshot): Promise<string | null> {
    const ownerAccountId = this.ports.ownerAccountId()
    if (!ownerAccountId) {
      return null
    }
    const receiverItemUid = await this.syncReceiverBot(delegation, ownerAccountId)
    const senderItemUid = await this.syncSenderBot(delegation, ownerAccountId)
    return receiverItemUid ?? senderItemUid
  }

  private async syncReceiverBot(
    delegation: DelegationSnapshot,
    ownerAccountId: AccountId
  ): Promise<string | null> {
    const targetBotId = delegation.to_bot_id ?? delegation.passed_from_bot_id
    if (!targetBotId || !this.ports.isLocalBot(targetBotId)) {
      return null
    }
    if (delegation.to_account_id !== ownerAccountId) {
      return null
    }

    const sessionId = await this.ports.resolveMemberSessionId(
      delegation.conversation_id,
      targetBotId
    )
    const requesterName = this.ports.resolveAccountName?.(delegation.from_account_id) ?? null
    const policy = resolveTurnToolPolicy({
      conversation_id: delegation.conversation_id,
      trigger_message_id: delegation.origin_message_id,
      trigger_message_sequence: 1,
      bot_id: targetBotId,
      owner_account_id: ownerAccountId,
      requester_account_id: delegation.from_account_id,
      requester_display_name: requesterName ?? delegation.from_account_id,
      is_owner_request: delegation.from_account_id === ownerAccountId,
      is_requester_owner_contact: delegation.pass_to_owner,
      trigger_kind: 'delegation',
      from_bot_id: delegation.from_bot_id,
      joined_in: false
    })

    const key = this.cacheKey(delegation.delegation_id, targetBotId)
    let itemUid = await this.lookupExisting(delegation, targetBotId, ownerAccountId)

    if (!itemUid && delegation.to_kind === 'bot') {
      const conv = this.ports.resolveConversationInfo(delegation.conversation_id)
      itemUid = await this.projector.startRunItem({
        botId: targetBotId,
        sessionId,
        conversationId: delegation.conversation_id,
        conversationKind: conv.kind,
        conversationTitle: conv.title,
        triggerText: delegation.details
          ? `${delegation.subject}\n\n${delegation.details}`
          : delegation.subject,
        policy,
        delegationId: delegation.delegation_id
      })
      this.itemUidByKey.set(key, itemUid)
    }

    if (!itemUid) {
      return null
    }

    // Reassigned from Bot to owner in person (`passed_to_person`): surface as `needs_you` for owner.
    if (delegation.to_kind === 'person' && delegation.passed_from_bot_id) {
      await this.projector.markNeedsOwner({
        itemUid,
        botId: targetBotId,
        sessionId,
        question: delegation.subject,
        context: delegation.details || undefined,
        intent: 'decision'
      })
      return itemUid
    }

    if (await this.discussions.sync(delegation, { itemUid, botId: targetBotId, sessionId })) {
      return itemUid
    }
    switch (delegation.state) {
      case 'requested':
      case 'accepted':
        await this.projector.markWorking({ itemUid, botId: targetBotId, sessionId })
        break
      case 'asked_back':
        await this.projector.markWaiting({
          itemUid,
          botId: targetBotId,
          sessionId,
          waitNote: requesterName
            ? `Waiting on ${requesterName}'s answer`
            : 'Waiting on requester answer'
        })
        break
      case 'done':
        await this.projector.completeDone({
          itemUid,
          botId: targetBotId,
          sessionId,
          summary: delegation.result_text ?? 'Completed delegation.',
          policy
        })
        this.settled(key)
        break
      case 'withdrawn':
        await this.projector.cancelItem({
          itemUid,
          botId: targetBotId,
          sessionId,
          reason: requesterName ? `Withdrawn by ${requesterName}` : 'Withdrawn by sender',
          policy
        })
        this.settled(key)
        break
      case 'declined':
      case 'failed':
        await this.projector.cancelItem({
          itemUid,
          botId: targetBotId,
          sessionId,
          reason:
            delegation.decline_reason ?? (delegation.state === 'failed' ? 'Failed' : 'Declined'),
          policy
        })
        this.settled(key)
        break
    }

    return itemUid
  }

  private async syncSenderBot(
    delegation: DelegationSnapshot,
    ownerAccountId: AccountId
  ): Promise<string | null> {
    if (delegation.from_kind !== 'bot' || !delegation.from_bot_id) {
      return null
    }
    const senderBotId = delegation.from_bot_id
    if (delegation.from_account_id !== ownerAccountId || !this.ports.isLocalBot(senderBotId)) {
      return null
    }
    // Same bot is already guarded by anti-self-handoff; never double-project.
    if (delegation.to_bot_id === senderBotId) {
      return null
    }

    const sessionId = await this.ports.resolveMemberSessionId(
      delegation.conversation_id,
      senderBotId
    )
    const targetName =
      (delegation.to_bot_id
        ? this.ports.resolveBotName?.(delegation.conversation_id, delegation.to_bot_id)
        : null) ??
      this.ports.resolveAccountName?.(delegation.to_account_id) ??
      delegation.to_bot_id ??
      delegation.to_account_id
    const policy = resolveTurnToolPolicy({
      conversation_id: delegation.conversation_id,
      trigger_message_id: delegation.origin_message_id,
      trigger_message_sequence: 1,
      bot_id: senderBotId,
      owner_account_id: ownerAccountId,
      requester_account_id: ownerAccountId,
      requester_display_name: '',
      is_owner_request: true,
      is_requester_owner_contact: true,
      trigger_kind: 'delegation',
      joined_in: false
    })

    const key = this.cacheKey(delegation.delegation_id, senderBotId)
    let itemUid = await this.lookupExisting(delegation, senderBotId, ownerAccountId)

    if (!itemUid) {
      const conv = this.ports.resolveConversationInfo(delegation.conversation_id)
      itemUid = await this.projector.startRunItem({
        botId: senderBotId,
        sessionId,
        conversationId: delegation.conversation_id,
        conversationKind: conv.kind,
        conversationTitle: conv.title,
        triggerText: delegation.details
          ? `${delegation.subject}\n\n${delegation.details}`
          : delegation.subject,
        policy,
        delegationId: delegation.delegation_id
      })
      this.itemUidByKey.set(key, itemUid)
    }

    if (await this.discussions.sync(delegation, { itemUid, botId: senderBotId, sessionId })) {
      return itemUid
    }
    switch (delegation.state) {
      case 'requested':
      case 'accepted':
        await this.projector.markWaiting({
          itemUid,
          botId: senderBotId,
          sessionId,
          waitNote: `Waiting on ${targetName}`
        })
        break
      case 'asked_back':
        await this.projector.markNeedsOwner({
          itemUid,
          botId: senderBotId,
          sessionId,
          question: delegation.question_text ?? delegation.subject,
          context: `Question from ${targetName} on "${delegation.subject}"`,
          intent: 'decision'
        })
        break
      case 'done':
        await this.projector.completeDone({
          itemUid,
          botId: senderBotId,
          sessionId,
          summary: delegation.result_text ?? `Completed by ${targetName}.`,
          policy
        })
        this.settled(key)
        break
      case 'withdrawn':
      case 'declined':
      case 'failed':
        await this.projector.cancelItem({
          itemUid,
          botId: senderBotId,
          sessionId,
          reason:
            delegation.decline_reason ??
            (delegation.state === 'withdrawn'
              ? 'Withdrawn'
              : delegation.state === 'failed'
                ? `${targetName} could not finish`
                : `Declined by ${targetName}`),
          policy
        })
        this.settled(key)
        break
    }

    return itemUid
  }
}
