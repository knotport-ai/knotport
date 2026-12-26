// A checkout as the activity card draws it, from the seller's own read of it.
import type { CheckoutSession, NetworkResource } from '../../../../shared/ucp/ucp-wire'
import type { UcpActivityStatus, UcpActivityView } from './InlineUcpActivityBlock'
import type { UcpCheckoutView } from './ucp-rpc'

export function checkoutActivityStatus(checkout: CheckoutSession): UcpActivityStatus {
  if (checkout.owner_approval_state === 'pending') {
    return 'pending_approval'
  }
  if (checkout.owner_approval_state === 'declined') {
    return 'declined'
  }
  if (
    checkout.owner_approval_state === 'approved' ||
    checkout.order_id ||
    checkout.status === 'completed'
  ) {
    return 'approved'
  }
  return checkout.status === 'canceled' ? 'expired' : 'negotiating'
}

function buyerName(checkout: CheckoutSession, fallback: string): string {
  const buyer = checkout.buyer ?? {}
  for (const key of ['display_name', 'name', 'email']) {
    const value = buyer[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return fallback
}

export function checkoutActivityView(
  view: UcpCheckoutView,
  resource: Pick<NetworkResource, 'title' | 'canonical_uri'> | null,
  fallbackBuyer: string
): UcpActivityView {
  const { checkout } = view
  return {
    id: `checkout:${checkout.checkout_id}`,
    resourceId: view.resourceId,
    resourceTitle: resource?.title ?? view.resourceId,
    resourceAddress: resource?.canonical_uri ?? view.resourceId,
    checkoutId: checkout.checkout_id,
    negotiationId: checkout.negotiation_id,
    orderId: view.order?.order_id ?? checkout.order_id,
    buyerName: buyerName(checkout, fallbackBuyer),
    status: checkoutActivityStatus(checkout),
    settlementPolicy: checkout.settlement_policy,
    currency: checkout.currency,
    totalMinor: checkout.total_minor,
    lineItems: checkout.line_items,
    expiresAt: checkout.expires_at,
    createdAt: checkout.created_at ?? null
  }
}
