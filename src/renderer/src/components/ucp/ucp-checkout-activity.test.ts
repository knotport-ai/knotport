import { describe, expect, it } from 'vitest'
import type { CheckoutSession } from '../../../../shared/ucp/ucp-wire'
import { checkoutActivityStatus, checkoutActivityView } from './ucp-checkout-activity'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a partial checkout with only the fields the activity view reads.
const checkout = {
  checkout_id: 'chk_1',
  resource_id: 'res_1',
  negotiation_id: 'neg_1',
  status: 'requires_escalation',
  settlement_policy: 'owner_approval',
  owner_approval_state: 'pending',
  currency: 'USD',
  line_items: [],
  total_minor: 4200,
  buyer: { display_name: 'Rin' },
  order_id: null,
  expires_at: '2027-01-01T00:00:00Z'
} as unknown as CheckoutSession

describe('checkout activity', () => {
  it('maps approval states onto card statuses', () => {
    expect(checkoutActivityStatus(checkout)).toBe('pending_approval')
    expect(checkoutActivityStatus({ ...checkout, owner_approval_state: 'declined' })).toBe(
      'declined'
    )
    expect(
      checkoutActivityStatus({ ...checkout, owner_approval_state: null, order_id: 'ord_1' })
    ).toBe('approved')
    expect(
      checkoutActivityStatus({ ...checkout, owner_approval_state: null, status: 'canceled' })
    ).toBe('expired')
  })

  it('names the buyer and the resource, falling back when unknown', () => {
    const view = checkoutActivityView(
      { resourceId: 'res_1', checkout, order: null },
      { title: 'Ceramic Store', canonical_uri: 'knotport://u/123456789/store' },
      'A buyer'
    )
    expect(view).toMatchObject({
      resourceTitle: 'Ceramic Store',
      resourceAddress: 'knotport://u/123456789/store',
      buyerName: 'Rin',
      checkoutId: 'chk_1',
      totalMinor: 4200
    })
    const bare = checkoutActivityView(
      { resourceId: 'res_1', checkout: { ...checkout, buyer: null }, order: null },
      null,
      'A buyer'
    )
    expect(bare).toMatchObject({ resourceTitle: 'res_1', buyerName: 'A buyer' })
  })
})
