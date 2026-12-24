// Which Bot Item stands for a delegation on each side of it, found by its link and kept while it is open.
import type { AccountId } from '../../../shared/conversations/people'
import type { BotId, ConversationId, DelegationId } from '../../../shared/conversations/chat-view'
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import { botItemUidOfRef } from '../../../shared/conversations/origin-chain-wire'
import type { BotItemLineage } from '../../../shared/bots/bot-item-lineage'
import { DiscussionItemStatus } from './delegation-item-discussion'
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
  /** The run that sent a delegation, when one of this computer's bots did. */
  lineageOf?: (
    delegation: Pick<DelegationSnapshot, 'delegation_id' | 'origin_chain'>
  ) => BotItemLineage | null
  resolveBotName?: (conversationId: ConversationId, botId: BotId) => string | null
}

/** What was handed over here is part of the sender's item, when this account has it, and of the run that
 *  sent it, which the server names to everyone in the chat. */
function receivedLineage(
  { origin_chain: chain }: Pick<DelegationSnapshot, 'origin_chain'>,
  senderItem: string | null
): BotItemLineage | null {
  const parentItemId = senderItem ?? botItemUidOfRef(chain?.parent_item_ref)
  if (!parentItemId && !chain?.parent_run_id) {
    return null
  }
  return {
    ...(chain?.parent_run_id ? { parentRunId: chain.parent_run_id } : {}),
    ...(parentItemId ? { parentItemId } : {})
  }
}

export class DelegationItems {
  readonly projector: SharedGroupBotItemProjector
  readonly discussions: DiscussionItemStatus
  private readonly itemUidByKey = new Map<string, string>()
  private readonly adopted = new Set<string>()

  constructor(readonly ports: DelegationItemBridgePorts) {
    this.projector = new SharedGroupBotItemProjector(ports.items)
    this.discussions = new DiscussionItemStatus(this.projector, ports.resolveAccountName)
  }

  cacheKey(delegationId: DelegationId, botId: BotId): string {
    return `${delegationId}:${botId}`
  }

  remember(key: string, itemUid: string): void {
    this.itemUidByKey.set(key, itemUid)
  }

  settled(key: string): void {
    this.itemUidByKey.delete(key)
    this.discussions.forget(key)
  }

  /** Ties both sides' items to the work they are part of: what was handed over to the item of whoever
   *  sent it, and that one to the run it was sent from. Trouble here never holds up the items. */
  async tie(
    delegation: Pick<DelegationSnapshot, 'delegation_id' | 'conversation_id' | 'origin_chain'>,
    accountId: AccountId,
    { senderItem, receiverItem }: { senderItem: string | null; receiverItem: string | null }
  ): Promise<void> {
    const ties: [string | null, BotItemLineage | null | undefined][] = [
      [receiverItem, receivedLineage(delegation, senderItem)],
      [senderItem, senderItem ? this.ports.lineageOf?.(delegation) : null]
    ]
    for (const [uid, lineage] of ties) {
      if (!uid || !lineage || uid === lineage.parentItemId || this.adopted.has(uid)) {
        continue
      }
      try {
        await this.ports.items.adoptLineage?.(uid, lineage, {
          accountId,
          conversationId: delegation.conversation_id
        })
        this.adopted.add(uid)
      } catch (error) {
        console.warn('[bots] could not say what a handed-over item is part of', error)
      }
    }
  }

  async lookupExisting(
    delegation: Pick<DelegationSnapshot, 'delegation_id' | 'conversation_id'>,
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
}
