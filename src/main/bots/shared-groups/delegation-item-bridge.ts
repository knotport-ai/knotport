// Bidirectional Delegation <-> BotItem bridge for Bot-targeted delegations (Directions 1 & 2)
// and Bot-originated delegations (Direction 4 & `bot_to_bot`), keeping `item_links.kind = 'delegation'`
// and `acts_for_accounts` in sync on both sender and receiver sides without duplicating items.
import type { AccountId } from '../../../shared/conversations/people'
import type { DelegationId } from '../../../shared/conversations/chat-view'
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import { DelegationItems, type DelegationItemBridgePorts } from './delegation-items'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import {
  SentDelegationItems,
  type SentDelegation,
  type SentDelegationRunPhase
} from './sent-delegation-items'

/**
 * Projects incoming Bot-targeted delegations AND outgoing Bot-originated delegations into real
 * `BotItem` rows linked via `item_links(kind = 'delegation', ref = delegation_id)` and keeps
 * their status synchronized across every delegation state transition.
 */
export class DelegationItemBridge {
  private readonly items: DelegationItems
  private readonly sent: SentDelegationItems
  private readonly queues = new Map<DelegationId, Promise<unknown>>()

  constructor(ports: DelegationItemBridgePorts) {
    this.items = new DelegationItems(ports)
    this.sent = new SentDelegationItems(this.items)
  }

  /** One at a time for each delegation, so an item never ends on older news than it was told. */
  private inTurn<T>(delegationId: DelegationId, work: () => Promise<T>): Promise<T> {
    const before = this.queues.get(delegationId) ?? Promise.resolve()
    const turn = before.then(work, work)
    this.queues.set(delegationId, turn)
    const done = (): void => {
      if (this.queues.get(delegationId) === turn) {
        this.queues.delete(delegationId)
      }
    }
    turn.then(done, done)
    return turn
  }

  /** Handles `delegation.created` or `delegation.updated` for local sender and/or receiver Bots. */
  syncDelegation(delegation: DelegationSnapshot): Promise<string | null> {
    return this.inTurn(delegation.delegation_id, () => this.syncBothSides(delegation))
  }

  /** News of the run on a delegation one of these bots sent. */
  syncSentRun(
    delegationId: DelegationId,
    phase: SentDelegationRunPhase,
    readSent: () => Promise<SentDelegation | null>
  ): Promise<void> {
    return this.inTurn(delegationId, () => this.sent.syncRun(delegationId, phase, readSent))
  }

  private async syncBothSides(delegation: DelegationSnapshot): Promise<string | null> {
    const ownerAccountId = this.items.ports.ownerAccountId()
    if (!ownerAccountId) {
      return null
    }
    // Each side has its own Item: trouble with one must not leave the other on old news.
    const [receiver] = await Promise.allSettled([this.syncReceiverBot(delegation, ownerAccountId)])
    const senderItemUid = await this.sent.sync(delegation, ownerAccountId)
    await this.items.tie(delegation, ownerAccountId, {
      senderItem: senderItemUid,
      receiverItem: receiver.status === 'fulfilled' ? receiver.value : null
    })
    if (receiver.status === 'rejected') {
      throw receiver.reason
    }
    return receiver.value ?? senderItemUid
  }

  private async syncReceiverBot(
    delegation: DelegationSnapshot,
    ownerAccountId: AccountId
  ): Promise<string | null> {
    const targetBotId = delegation.to_bot_id ?? delegation.passed_from_bot_id
    if (!targetBotId || !this.items.ports.isLocalBot(targetBotId)) {
      return null
    }
    if (delegation.to_account_id !== ownerAccountId) {
      return null
    }

    const sessionId = await this.items.ports.resolveMemberSessionId(
      delegation.conversation_id,
      targetBotId
    )
    const requesterName = this.items.ports.resolveAccountName?.(delegation.from_account_id) ?? null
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

    const key = this.items.cacheKey(delegation.delegation_id, targetBotId)
    let itemUid = await this.items.lookupExisting(delegation, targetBotId, ownerAccountId)
    const isNew = !itemUid

    if (!itemUid && delegation.to_kind === 'bot') {
      const conv = this.items.ports.resolveConversationInfo(delegation.conversation_id)
      itemUid = await this.items.projector.startRunItem({
        botId: targetBotId,
        sessionId,
        conversationId: delegation.conversation_id,
        conversationKind: conv.kind,
        conversationTitle: conv.title,
        triggerText: delegation.details
          ? `${delegation.subject}\n\n${delegation.details}`
          : delegation.subject,
        subject: delegation.subject,
        policy,
        originMessageId: delegation.origin_message_id,
        delegationId: delegation.delegation_id
      })
      this.items.remember(key, itemUid)
    }

    if (!itemUid) {
      return null
    }

    // Reassigned from Bot to owner in person (`passed_to_person`): surface as `needs_you` for owner.
    if (delegation.to_kind === 'person' && delegation.passed_from_bot_id) {
      await this.items.projector.markNeedsOwner({
        itemUid,
        botId: targetBotId,
        sessionId,
        question: delegation.subject,
        context: delegation.details || undefined,
        intent: 'decision'
      })
      return itemUid
    }

    if (await this.items.discussions.sync(delegation, { itemUid, botId: targetBotId, sessionId })) {
      return itemUid
    }
    switch (delegation.state) {
      case 'requested':
        // Asked, not begun: its run accepts it once it starts, or asks the owner first.
        if (isNew) {
          await this.items.projector.markWaiting({
            itemUid,
            botId: targetBotId,
            sessionId,
            waitNote: 'Not started yet'
          })
        }
        break
      case 'accepted':
        await this.items.projector.markWorking({ itemUid, botId: targetBotId, sessionId })
        break
      case 'asked_back':
        await this.items.projector.markWaiting({
          itemUid,
          botId: targetBotId,
          sessionId,
          waitNote: requesterName
            ? `Waiting on ${requesterName}'s answer`
            : 'Waiting on requester answer',
          waitsOn: 'person'
        })
        break
      case 'done':
        await this.items.projector.completeDone({
          itemUid,
          botId: targetBotId,
          sessionId,
          summary: delegation.result_text ?? 'Completed delegation.',
          policy
        })
        this.items.settled(key)
        break
      case 'withdrawn':
        await this.items.projector.cancelItem({
          itemUid,
          botId: targetBotId,
          sessionId,
          reason: requesterName ? `Withdrawn by ${requesterName}` : 'Withdrawn by sender',
          policy
        })
        this.items.settled(key)
        break
      case 'declined':
      case 'failed':
        await this.items.projector.cancelItem({
          itemUid,
          botId: targetBotId,
          sessionId,
          reason:
            delegation.decline_reason ?? (delegation.state === 'failed' ? 'Failed' : 'Declined'),
          policy
        })
        this.items.settled(key)
        break
    }

    return itemUid
  }
}
