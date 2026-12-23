// Which Bot Item stands for a delegation on each side of it, found by its link and kept while it is open.
import type { AccountId } from '../../../shared/conversations/people'
import type { BotId, ConversationId, DelegationId } from '../../../shared/conversations/chat-view'
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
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
  resolveBotName?: (conversationId: ConversationId, botId: BotId) => string | null
}

export class DelegationItems {
  readonly projector: SharedGroupBotItemProjector
  readonly discussions: DiscussionItemStatus
  private readonly itemUidByKey = new Map<string, string>()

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
