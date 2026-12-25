// CLI handlers for `knotport network negotiate start|status|counter|accept|withdraw` (the buyer's
// side of a negotiation) and `network share-link create|list|revoke` (the owner's unlisted links).
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { assertNotConfinedSession, booleanFlag, parseIntFlag, stringFlag } from './network-format'

type NegotiationItem = {
  variant_id: string
  quantity: number
  proposed_unit_price_minor?: number
  currency?: string
}

type NegotiationView = {
  resourceId?: string
  negotiation: {
    negotiation_id: string
    resource_id: string
    state: string
    current_round: number
    max_rounds: number
    version: number
    expires_at: string
    checkout_id: string | null
    order_id: string | null
  }
  events: unknown[]
}

type ShareLinkCreated = {
  token_id: string
  share_uri: string
  share_https_url: string
  can_negotiate: boolean
  can_order: boolean
  expires_at: string | null
}

type ShareLinkView = {
  token_id: string
  label: string
  can_negotiate: boolean
  can_order: boolean
  use_count: number
  max_uses: number | null
  expires_at: string | null
  revoked_at: string | null
}

const ITEM_PATTERN = /^([^:\s]+)(?::(\d+))?(?::(\d+(?:\.\d{1,2})?))?$/

/** `variant[:qty[:unit price]]`, comma-separated; prices are in major units of `currency`. */
export function parseNegotiationItems(
  raw: string | undefined,
  currency?: string
): NegotiationItem[] {
  if (!raw) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Missing --items. Use variant[:qty[:unit price]], comma-separated (e.g. mug-blue:2:18.00).'
    )
  }
  return raw.split(',').map((entry) => {
    const match = ITEM_PATTERN.exec(entry.trim())
    const quantity = Number(match?.[2] ?? '1')
    if (!match?.[1] || quantity < 1) {
      throw new RuntimeClientError(
        'invalid_argument',
        `Invalid --items entry "${entry}": expected variant[:qty[:unit price]].`
      )
    }
    return {
      variant_id: match[1],
      quantity,
      ...(match[3] !== undefined
        ? { proposed_unit_price_minor: Math.round(Number(match[3]) * 100) }
        : {}),
      ...(currency ? { currency: currency.toUpperCase() } : {})
    }
  })
}

function requiredFlag(ctx: HandlerContext, name: string, hint: string): string {
  const value = stringFlag(ctx, name)
  if (!value) {
    throw new RuntimeClientError('invalid_argument', `Missing required ${hint}.`)
  }
  return value
}

function negotiationRef(ctx: HandlerContext): { resource: string; negotiationId: string } {
  return {
    resource: requiredFlag(ctx, 'resource', 'resource ID or address'),
    negotiationId: requiredFlag(ctx, 'negotiation', '--negotiation <id>')
  }
}

function decisionExtras(ctx: HandlerContext): { message?: string; expectedVersion?: number } {
  const message = stringFlag(ctx, 'message')
  const expectedVersion = parseIntFlag(ctx, 'expected-version', 1)
  return {
    ...(message ? { message } : {}),
    ...(expectedVersion !== undefined ? { expectedVersion } : {})
  }
}

export function formatNegotiation(view: NegotiationView): string {
  const { negotiation } = view
  const lines = [
    `Negotiation ${negotiation.negotiation_id} on ${negotiation.resource_id}: ${negotiation.state}`,
    `Round ${negotiation.current_round} of ${negotiation.max_rounds} | version ${negotiation.version} | expires ${negotiation.expires_at}`
  ]
  if (negotiation.checkout_id) {
    lines.push(`Checkout: ${negotiation.checkout_id} (the owner approves any order)`)
  }
  if (negotiation.order_id) {
    lines.push(`Order: ${negotiation.order_id}`)
  }
  return lines.join('\n')
}

const handleNegotiateStart: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const token = stringFlag(ctx, 'token')
  const response = await ctx.client.call<NegotiationView>('ucp.negotiations.start', {
    address: requiredFlag(ctx, 'resource', 'resource ID or address'),
    intent: requiredFlag(ctx, 'intent', '--intent <what you want>'),
    items: parseNegotiationItems(stringFlag(ctx, 'items'), stringFlag(ctx, 'currency')),
    ...(token ? { token } : {})
  })
  printResult(response, ctx.json, formatNegotiation)
}

const handleNegotiateStatus: CommandHandler = async (ctx) => {
  const response = await ctx.client.call<NegotiationView>(
    'ucp.negotiations.get',
    negotiationRef(ctx)
  )
  printResult(response, ctx.json, formatNegotiation)
}

const handleNegotiateCounter: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const response = await ctx.client.call<NegotiationView>('ucp.negotiations.counter', {
    ...negotiationRef(ctx),
    items: parseNegotiationItems(stringFlag(ctx, 'items'), stringFlag(ctx, 'currency')),
    ...decisionExtras(ctx)
  })
  printResult(response, ctx.json, formatNegotiation)
}

function decisionHandler(method: string): CommandHandler {
  return async (ctx) => {
    assertNotConfinedSession()
    const response = await ctx.client.call<NegotiationView>(method, {
      ...negotiationRef(ctx),
      ...decisionExtras(ctx)
    })
    printResult(response, ctx.json, formatNegotiation)
  }
}

const handleShareLinkCreate: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const label = stringFlag(ctx, 'label')
  const maxUses = parseIntFlag(ctx, 'max-uses', 1, 100_000)
  const expiresInDays = parseIntFlag(ctx, 'expires-days', 1, 365)
  const response = await ctx.client.call<ShareLinkCreated>('ucp.resources.tokens.create', {
    resourceId: requiredFlag(ctx, 'id', 'resource ID'),
    ...(label ? { label } : {}),
    canNegotiate: booleanFlag(ctx, 'can-negotiate'),
    canOrder: booleanFlag(ctx, 'can-order'),
    ...(maxUses !== undefined ? { maxUses } : {}),
    ...(expiresInDays !== undefined ? { expiresInDays } : {})
  })
  printResult(response, ctx.json, (link) =>
    [
      `Share link ${link.token_id}: ${link.share_https_url}`,
      `Knotport URI: ${link.share_uri}`,
      `Can negotiate: ${link.can_negotiate ? 'yes' : 'no'} | Can order: ${link.can_order ? 'yes' : 'no'} | Expires: ${link.expires_at ?? 'never'}`,
      'The link is shown once; anyone who has it can read this resource.'
    ].join('\n')
  )
}

export function formatShareLinks(links: ShareLinkView[]): string {
  if (links.length === 0) {
    return 'No share links for this resource.'
  }
  return links
    .map((link) => {
      const state = link.revoked_at
        ? 'revoked'
        : `used ${link.use_count}/${link.max_uses ?? 'unlimited'}`
      const rights = [link.can_negotiate ? 'negotiate' : null, link.can_order ? 'order' : null]
        .filter(Boolean)
        .join(', ')
      return `${link.token_id}  ${link.label || '(no label)'}  [${state}${rights ? `, ${rights}` : ''}]  expires ${link.expires_at ?? 'never'}`
    })
    .join('\n')
}

const handleShareLinkList: CommandHandler = async (ctx) => {
  const response = await ctx.client.call<ShareLinkView[]>('ucp.resources.tokens.list', {
    resourceId: requiredFlag(ctx, 'id', 'resource ID')
  })
  printResult(response, ctx.json, formatShareLinks)
}

const handleShareLinkRevoke: CommandHandler = async (ctx) => {
  assertNotConfinedSession()
  const response = await ctx.client.call<{ revoked: boolean; tokenId: string }>(
    'ucp.resources.tokens.revoke',
    {
      resourceId: requiredFlag(ctx, 'id', 'resource ID'),
      tokenId: requiredFlag(ctx, 'token-id', 'share link ID')
    }
  )
  printResult(response, ctx.json, (result) => `Revoked share link ${result.tokenId}`)
}

export const NETWORK_NEGOTIATE_HANDLERS: Record<string, CommandHandler> = {
  'network negotiate start': handleNegotiateStart,
  'network negotiate status': handleNegotiateStatus,
  'network negotiate counter': handleNegotiateCounter,
  'network negotiate accept': decisionHandler('ucp.negotiations.accept'),
  'network negotiate withdraw': decisionHandler('ucp.negotiations.withdraw'),
  'network share-link create': handleShareLinkCreate,
  'network share-link list': handleShareLinkList,
  'network share-link revoke': handleShareLinkRevoke
}
