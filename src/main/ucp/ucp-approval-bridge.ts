// Projects pending `owner_approval` UCP checkouts into local Bot Items (`needs_you`)
// mirroring `DelegationItemBridge`; the item page draws the approval card from its
// `item_links(kind = 'ucp_order', ref = checkout_id)` link, which also deduplicates Items.
import type { BotId, ConversationId, ServerMessageId } from '../../shared/conversations/chat-view'
import type { AccountId } from '../../shared/conversations/people'
import type { CheckoutLineItem } from '../../shared/ucp/ucp-wire'
import { resolveTurnToolPolicy } from '../bots/shared-groups/non-owner-tool-policy'
import {
  SharedGroupBotItemProjector,
  type SharedGroupBotItemsPort,
  type SharedGroupItemConversationKind
} from '../bots/shared-groups/shared-group-bot-item-projector'

export type UcpApprovalBridgePorts = {
  items: SharedGroupBotItemsPort
  /** The open Item already linked to this checkout (`item_links` kind `ucp_order`), if any. */
  findItemByCheckoutId: (
    checkoutId: string,
    botId: BotId,
    scope: { accountId: AccountId; conversationId: ConversationId }
  ) => Promise<string | null> | string | null
  ownerAccountId: () => AccountId | null
  resolveConversationInfo: (conversationId: ConversationId) => {
    kind: SharedGroupItemConversationKind
    title: string
  }
  resolveMemberSessionId: (conversationId: ConversationId, botId: BotId) => Promise<string>
}

export type ProjectPendingCheckoutApprovalInput = {
  resourceId: string
  resourceTitle: string
  checkoutId: string
  negotiationId?: string | null
  conversationId: ConversationId
  originMessageId: ServerMessageId
  botId: BotId
  requesterAccountId: AccountId
  requesterDisplayName: string
  requesterProfileUri?: string
  currency: string
  totalMinor: number
  lineItems: readonly CheckoutLineItem[]
  reason?: string
}

function formatMinorAmount(amountMinor: number, currency: string): string {
  const major = (amountMinor / 100).toFixed(2)
  return `${currency.toUpperCase()} ${major}`
}

export class UcpApprovalBridge {
  private readonly projector: SharedGroupBotItemProjector
  private readonly itemUidByCheckout = new Map<string, string>()

  constructor(private readonly ports: UcpApprovalBridgePorts) {
    this.projector = new SharedGroupBotItemProjector(ports.items)
  }

  /** Projects a pending `owner_approval` checkout into a `needs_you` Bot Item. */
  async projectPendingApproval(input: ProjectPendingCheckoutApprovalInput): Promise<string | null> {
    const ownerAccountId = this.ports.ownerAccountId()
    if (!ownerAccountId) {
      return null
    }
    const sessionId = await this.ports.resolveMemberSessionId(input.conversationId, input.botId)
    const policy = resolveTurnToolPolicy({
      conversation_id: input.conversationId,
      trigger_message_id: input.originMessageId,
      trigger_message_sequence: 1,
      bot_id: input.botId,
      owner_account_id: ownerAccountId,
      requester_account_id: input.requesterAccountId,
      requester_display_name: input.requesterDisplayName,
      is_owner_request: false,
      is_requester_owner_contact: false,
      trigger_kind: 'ucp_checkout_approval',
      joined_in: false,
      ucp_resource_id: input.resourceId,
      ucp_negotiation_id: input.negotiationId ?? null,
      ucp_checkout_id: input.checkoutId,
      requester_profile_uri: input.requesterProfileUri ?? null
    })

    let itemUid =
      this.itemUidByCheckout.get(input.checkoutId) ??
      (await this.ports.findItemByCheckoutId(input.checkoutId, input.botId, {
        accountId: ownerAccountId,
        conversationId: input.conversationId
      }))

    const summaryLine = `${input.requesterDisplayName} requested an order on ${input.resourceTitle} (${formatMinorAmount(input.totalMinor, input.currency)})`

    if (!itemUid) {
      const conv = this.ports.resolveConversationInfo(input.conversationId)
      itemUid = await this.projector.startRunItem({
        botId: input.botId,
        sessionId,
        conversationId: input.conversationId,
        conversationKind: conv.kind,
        conversationTitle: conv.title,
        triggerText: summaryLine,
        policy,
        ucpOrderId: input.checkoutId,
        ucpNegotiationId: input.negotiationId ?? null
      })
      this.itemUidByCheckout.set(input.checkoutId, itemUid)
    }

    const itemLines = input.lineItems
      .map(
        (line) =>
          `${line.quantity} x ${line.title ?? line.sku ?? line.variant_id} (${formatMinorAmount(line.line_total_minor, line.currency)})`
      )
      .join(', ')

    await this.projector.markNeedsOwner({
      itemUid,
      botId: input.botId,
      sessionId,
      question: `Approve order ${input.checkoutId} for ${formatMinorAmount(input.totalMinor, input.currency)}?`,
      context: [input.reason ?? 'Owner approval required before capturing payment.', itemLines]
        .filter(Boolean)
        .join(' '),
      intent: 'decision'
    })

    return itemUid
  }

  /** Settles a pending checkout Bot Item after owner/admin approves or declines. */
  async settleApproval(args: {
    checkoutId: string
    conversationId: ConversationId
    botId: BotId
    requesterAccountId: AccountId
    requesterDisplayName: string
    outcome: 'approved' | 'declined'
    orderId?: string | null
    reason?: string
  }): Promise<void> {
    const ownerAccountId = this.ports.ownerAccountId()
    if (!ownerAccountId) {
      return
    }
    const itemUid =
      this.itemUidByCheckout.get(args.checkoutId) ??
      (await this.ports.findItemByCheckoutId(args.checkoutId, args.botId, {
        accountId: ownerAccountId,
        conversationId: args.conversationId
      }))
    if (!itemUid) {
      return
    }
    const sessionId = await this.ports.resolveMemberSessionId(args.conversationId, args.botId)
    const policy = resolveTurnToolPolicy({
      conversation_id: args.conversationId,
      trigger_message_id: '00000000-0000-0000-0000-000000000000' as ServerMessageId,
      trigger_message_sequence: 1,
      bot_id: args.botId,
      owner_account_id: ownerAccountId,
      requester_account_id: args.requesterAccountId,
      requester_display_name: args.requesterDisplayName,
      is_owner_request: false,
      is_requester_owner_contact: false,
      trigger_kind: 'ucp_checkout_approval',
      joined_in: false,
      ucp_checkout_id: args.checkoutId
    })

    await (args.outcome === 'approved'
      ? this.projector.completeDone({
          itemUid,
          botId: args.botId,
          sessionId,
          summary: args.orderId
            ? `Order ${args.orderId} approved and confirmed.`
            : 'Order approved.',
          policy
        })
      : this.projector.cancelItem({
          itemUid,
          botId: args.botId,
          sessionId,
          reason: args.reason ?? 'Order declined by owner.',
          policy
        }))
    this.itemUidByCheckout.delete(args.checkoutId)
  }
}
