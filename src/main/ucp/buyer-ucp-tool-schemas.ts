// Lazy Zod argument schemas and tool metadata for buyer-side UCP Bot tools.
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { UCP_DEFAULT_VERSION, type UcpProfile } from '../../shared/ucp/ucp-wire'

export const KNOTPORT_TEST_MOCK_PAYMENT_HANDLER = 'com.knotport.payment.test_mock'

export const BUYER_UCP_TOOL_NAMES = [
  'ucp_discover_resources',
  'ucp_inspect_resource',
  'ucp_start_negotiation',
  'ucp_checkout_create'
] as const

export type BuyerUcpToolName = (typeof BUYER_UCP_TOOL_NAMES)[number]

export const BuyerDiscoverResourcesArgsSchema = lazyZodSchema(() =>
  z.object({
    query: z.string().max(256).optional(),
    filters: z
      .object({
        kind: z.string().max(64).optional(),
        capability: z.string().max(128).optional(),
        tag: z.string().max(64).optional(),
        category: z.string().max(80).optional(),
        scope: z.enum(['public', 'contacts', 'groups', 'all']).optional(),
        onlineOnly: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional()
      })
      .optional()
  })
)
export type BuyerDiscoverResourcesArgs = z.infer<typeof BuyerDiscoverResourcesArgsSchema>

export const BuyerInspectResourceArgsSchema = lazyZodSchema(() =>
  z.object({
    address: z.string().trim().min(1).max(512),
    token: z.string().trim().min(1).max(256).optional(),
    requiredCapability: z.string().trim().min(1).max(128).optional()
  })
)
export type BuyerInspectResourceArgs = z.infer<typeof BuyerInspectResourceArgsSchema>

export const BuyerNegotiationItemSchema = lazyZodSchema(() =>
  z.object({
    variant_id: z.string().trim().min(1).max(128),
    sku: z.string().trim().min(1).max(128).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    quantity: z.number().int().min(1),
    proposed_unit_price_minor: z.number().int().min(0).optional(),
    currency: z.string().length(3).optional()
  })
)
export type BuyerNegotiationItem = z.infer<typeof BuyerNegotiationItemSchema>

export const BuyerStartNegotiationArgsSchema = lazyZodSchema(() =>
  z.object({
    address: z.string().trim().min(1).max(512),
    intent: z.string().trim().min(1).max(1_000),
    items: z.array(BuyerNegotiationItemSchema).min(1).max(50),
    token: z.string().trim().min(1).max(256).optional(),
    idempotencyKey: z.string().trim().min(1).max(128).optional()
  })
)
export type BuyerStartNegotiationArgs = z.infer<typeof BuyerStartNegotiationArgsSchema>

export const BuyerCheckoutLineItemInputSchema = lazyZodSchema(() =>
  z.object({
    variant_id: z.string().trim().min(1).max(128),
    sku: z.string().trim().min(1).max(128).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    quantity: z.number().int().min(1),
    unit_price_minor: z.number().int().min(0).optional(),
    currency: z.string().length(3).optional()
  })
)
export type BuyerCheckoutLineItemInput = z.infer<typeof BuyerCheckoutLineItemInputSchema>

export const BuyerPaymentInstrumentSchema = lazyZodSchema(() =>
  z.object({
    handler_id: z.string().trim().min(1).max(128).default(KNOTPORT_TEST_MOCK_PAYMENT_HANDLER),
    token: z.string().trim().min(1).max(512).optional(),
    outcome: z.enum(['authorize_ok', 'capture_ok', 'decline', 'insufficient_funds']).optional(),
    metadata: z.record(z.string(), z.unknown()).optional()
  })
)
export type BuyerPaymentInstrument = z.infer<typeof BuyerPaymentInstrumentSchema>

export const BuyerCheckoutCreateArgsSchema = lazyZodSchema(() =>
  z.object({
    address: z.string().trim().min(1).max(512),
    lineItems: z.array(BuyerCheckoutLineItemInputSchema).min(1).max(50),
    paymentInstrument: BuyerPaymentInstrumentSchema.optional(),
    negotiationId: z.string().trim().min(1).max(128).optional(),
    agreedTermsHash: z.string().trim().min(1).max(128).optional(),
    buyer: z.record(z.string(), z.unknown()).optional(),
    fulfillment: z.record(z.string(), z.unknown()).optional(),
    token: z.string().trim().min(1).max(256).optional(),
    idempotencyKey: z.string().trim().min(1).max(128).optional()
  })
)
export type BuyerCheckoutCreateArgs = z.infer<typeof BuyerCheckoutCreateArgsSchema>

export type BuyerUcpToolDefinition = {
  name: BuyerUcpToolName
  description: string
  inputSchema: z.ZodType
}

export const BUYER_UCP_TOOL_DEFINITIONS: readonly BuyerUcpToolDefinition[] = [
  {
    name: 'ucp_discover_resources',
    description: 'Search published UCP resources across the Knotport Context Network.',
    inputSchema: BuyerDiscoverResourcesArgsSchema
  },
  {
    name: 'ucp_inspect_resource',
    description:
      'Resolve a knotport:// or https:// resource address, fetch its /.well-known/ucp manifest, and compute intersected capabilities.',
    inputSchema: BuyerInspectResourceArgsSchema
  },
  {
    name: 'ucp_start_negotiation',
    description: 'Open a structured UCP negotiation session against a published resource.',
    inputSchema: BuyerStartNegotiationArgsSchema
  },
  {
    name: 'ucp_checkout_create',
    description:
      'Create a UCP checkout session for agreed line items using a supported payment instrument.',
    inputSchema: BuyerCheckoutCreateArgsSchema
  }
]

export function buildDefaultBuyerPlatformProfile(): UcpProfile {
  return {
    ucp: {
      version: UCP_DEFAULT_VERSION,
      services: {},
      capabilities: {
        'dev.ucp.shopping.checkout': [{ version: UCP_DEFAULT_VERSION }],
        'dev.ucp.shopping.catalog': [{ version: UCP_DEFAULT_VERSION }],
        'dev.ucp.shopping.catalog.search': [{ version: UCP_DEFAULT_VERSION }],
        'dev.ucp.shopping.catalog.lookup': [{ version: UCP_DEFAULT_VERSION }],
        'dev.ucp.shopping.order': [{ version: UCP_DEFAULT_VERSION }],
        'dev.ucp.shopping.fulfillment': [
          { version: UCP_DEFAULT_VERSION, extends: 'dev.ucp.shopping.checkout' }
        ],
        'dev.ucp.shopping.discount': [
          { version: UCP_DEFAULT_VERSION, extends: 'dev.ucp.shopping.checkout' }
        ],
        'com.knotport.negotiation': [
          { version: UCP_DEFAULT_VERSION, extends: 'dev.ucp.shopping.checkout' }
        ]
      },
      payment_handlers: {
        [KNOTPORT_TEST_MOCK_PAYMENT_HANDLER]: [
          { id: KNOTPORT_TEST_MOCK_PAYMENT_HANDLER, version: UCP_DEFAULT_VERSION }
        ]
      }
    },
    keys: []
  }
}
