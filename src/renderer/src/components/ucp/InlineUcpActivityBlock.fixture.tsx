// Presentational fixtures for InlineUcpActivityBlock covering pending owner approval,
// completed / approved order, active negotiation, and declined states in Light and Dark themes.
import { defineFixture } from '../../component-fixtures/component-fixture'
import { FIXTURE_NOW } from '../../component-fixtures/fixture-people'
import { InlineUcpActivityBlock, type UcpActivityView } from './InlineUcpActivityBlock'

const PENDING_APPROVAL: UcpActivityView = {
  id: 'ucp_act_pending',
  resourceId: 'res_ceramic_store_01',
  resourceTitle: 'Ceramic Studio Store',
  resourceAddress: 'knotport://group/ceramic-studio/store',
  checkoutId: 'chk_91b4',
  negotiationId: 'neg_402',
  orderId: null,
  buyerName: "Maya's Shopper",
  buyerPlatformLabel: 'Knotport',
  botName: 'Store helper',
  status: 'pending_approval',
  settlementPolicy: 'owner_approval',
  currency: 'USD',
  totalMinor: 10500,
  lineItems: [
    {
      variant_id: 'var_cobalt_mug',
      sku: 'MUG-COBALT-12',
      title: 'Cobalt Stoneware Mug',
      quantity: 5,
      unit_price_minor: 2100,
      line_total_minor: 10500,
      currency: 'USD'
    }
  ],
  expiresAt: new Date(FIXTURE_NOW + 22 * 3_600_000 + 45 * 60_000).toISOString(),
  createdAt: new Date(FIXTURE_NOW - 120_000).toISOString(),
  statusNote: 'Waiting for owner approval · 5 units reserved at $21.00 each'
}

const COMPLETED_ORDER: UcpActivityView = {
  id: 'ucp_act_approved',
  resourceId: 'res_ceramic_store_01',
  resourceTitle: 'Ceramic Studio Store',
  resourceAddress: 'knotport://group/ceramic-studio/store',
  checkoutId: 'chk_88a1',
  negotiationId: null,
  orderId: 'ord_91a',
  buyerName: 'Alex Rivera',
  buyerPlatformLabel: 'Google AI Mode',
  botName: 'Store helper',
  status: 'approved',
  settlementPolicy: 'auto_accept',
  currency: 'USD',
  totalMinor: 4800,
  lineItems: [
    {
      variant_id: 'var_cobalt_mug',
      sku: 'MUG-COBALT-12',
      title: 'Cobalt Stoneware Mug',
      quantity: 2,
      unit_price_minor: 2400,
      line_total_minor: 4800,
      currency: 'USD'
    }
  ],
  expiresAt: null,
  createdAt: new Date(FIXTURE_NOW - 600_000).toISOString(),
  statusNote: 'Order #ord_91a confirmed · Stock 10 → 8'
}

const NEGOTIATING: UcpActivityView = {
  id: 'ucp_act_negotiating',
  resourceId: 'res_ceramic_store_01',
  resourceTitle: 'Ceramic Studio Store',
  resourceAddress: 'knotport://group/ceramic-studio/store',
  checkoutId: null,
  negotiationId: 'neg_409',
  orderId: null,
  buyerName: "Lin's Procurement Bot",
  buyerPlatformLabel: 'Knotport',
  botName: 'Store helper',
  status: 'negotiating',
  settlementPolicy: 'owner_approval',
  currency: 'USD',
  totalMinor: 21000,
  lineItems: [
    {
      variant_id: 'var_espresso_set',
      sku: 'ESP-SET-04',
      title: 'Espresso Cup Set (4-pack)',
      quantity: 3,
      unit_price_minor: 7000,
      line_total_minor: 21000,
      currency: 'USD'
    }
  ],
  expiresAt: new Date(FIXTURE_NOW + 45 * 60_000).toISOString(),
  createdAt: new Date(FIXTURE_NOW - 30_000).toISOString(),
  statusNote: 'Evaluating counter-offer within price floor'
}

export const allStates = defineFixture({
  width: 680,
  render: () => (
    <div className="flex flex-col gap-5 bg-background p-6 text-foreground">
      <InlineUcpActivityBlock
        activity={PENDING_APPROVAL}
        canApprove
        nowMs={FIXTURE_NOW}
        onApprove={() => undefined}
        onDecline={() => undefined}
      />
      <InlineUcpActivityBlock activity={COMPLETED_ORDER} nowMs={FIXTURE_NOW} />
      <InlineUcpActivityBlock activity={NEGOTIATING} nowMs={FIXTURE_NOW} />
    </div>
  )
})
