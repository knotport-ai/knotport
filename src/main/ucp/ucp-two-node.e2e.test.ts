// Live two-node UCP End-to-End Integration Test Suite against `knotport-server` (PR 7a + 7b).
// Auto-skips gracefully when `KNOTPORT_UCP_E2E_SERVER_URL` is unset or unreachable.
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BotId, ConversationId, ServerMessageId } from '../../shared/conversations/chat-view'
import type { AccountId } from '../../shared/conversations/people'
import type { SharedGroupBotItemsPort } from '../bots/shared-groups/shared-group-bot-item-projector'
import type { SyncAuth } from '../people/people-sync-client'
import { KNOTPORT_TEST_MOCK_PAYMENT_HANDLER } from './buyer-ucp-tool-schemas'
import { LocalResourceBindingsStore } from './local-resource-bindings'
import { ResourceDataSandboxProxy } from './resource-data-sandbox-proxy'
import { StoreDbAdapter } from './store-db-adapter'
import { UcpApprovalBridge } from './ucp-approval-bridge'
import { createUcpCloudClient, UcpCloudRequestError } from './ucp-cloud-client'
import { UcpService } from './ucp-service'

const RAW_SERVER_URL = process.env.KNOTPORT_UCP_E2E_SERVER_URL?.trim() ?? ''
const SERVER_URL = RAW_SERVER_URL.replace(/\/+$/, '')

type ProvisionedAccount = {
  accountId: AccountId
  handle: string
  displayName: string
  auth: SyncAuth
}

async function isServerReachable(baseUrl: string): Promise<boolean> {
  if (!baseUrl) {
    return false
  }
  try {
    const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(2_500) })
    return res.ok
  } catch {
    return false
  }
}

async function provisionDevAccount(
  baseUrl: string,
  rolePrefix: string,
  runSuffix: string
): Promise<ProvisionedAccount> {
  const email = `ucp-${rolePrefix}-${runSuffix}@example.test`
  const handle = `${rolePrefix}${runSuffix}`
  const displayName = `UCP ${rolePrefix.toUpperCase()} ${runSuffix}`

  const codeRes = await fetch(`${baseUrl}/v1/cloud/auth/signup/code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email })
  })
  if (!codeRes.ok) {
    throw new Error(`signup/code failed (${codeRes.status}): ${await codeRes.text()}`)
  }
  const { verificationId } = (await codeRes.json()) as { verificationId: string }

  const devCodeRes = await fetch(
    `${baseUrl}/v1/dev/sign-in/codes?email=${encodeURIComponent(email)}`
  )
  if (!devCodeRes.ok) {
    throw new Error(`dev/sign-in/codes failed (${devCodeRes.status}): ${await devCodeRes.text()}`)
  }
  const { code: verificationCode } = (await devCodeRes.json()) as { code: string }

  const signupRes = await fetch(`${baseUrl}/v1/cloud/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email,
      password: `UcpE2e!${runSuffix}99`,
      verificationId,
      verificationCode,
      displayName,
      avatarSeed: `ucp-${rolePrefix}-${runSuffix}`
    })
  })
  if (!signupRes.ok) {
    throw new Error(`signup failed (${signupRes.status}): ${await signupRes.text()}`)
  }
  const signupBody = (await signupRes.json()) as {
    account: { accountId: string }
    session: { token: string }
  }
  const auth: SyncAuth = { baseUrl, accessToken: signupBody.session.token }

  const patchRes = await fetch(`${baseUrl}/v1/cloud/auth/me`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${auth.accessToken}`
    },
    body: JSON.stringify({ knotportId: handle })
  })
  if (!patchRes.ok) {
    throw new Error(`PATCH /v1/cloud/auth/me failed (${patchRes.status}): ${await patchRes.text()}`)
  }

  return {
    accountId: signupBody.account.accountId as AccountId,
    handle,
    displayName,
    auth
  }
}

function createInMemoryApprovalPorts(ownerAccountId: AccountId) {
  const itemsByUid = new Map<string, { status: string; question?: string; note?: string }>()
  const uidByCheckout = new Map<string, string>()

  let nextEventId = 1
  const itemsPort: SharedGroupBotItemsPort = {
    add: async (input) => {
      const uid = `item_${randomUUID().slice(0, 8)}`
      itemsByUid.set(uid, { status: input.status ?? 'working' })
      for (const link of input.links ?? []) {
        if (link.kind === 'ucp_order') {
          uidByCheckout.set(link.ref, uid)
        }
      }
      return { uid, eventId: nextEventId++, created: true }
    },
    set: async (uid, changes) => {
      const existing = itemsByUid.get(uid)
      if (existing) {
        if (changes.status) {
          existing.status = changes.status
        }
        const firstPrompt = changes.ask?.questions[0]?.prompt
        if (firstPrompt) {
          existing.question = firstPrompt
        }
      }
      return { uid, eventId: nextEventId++ }
    },
    close: async (uid, to, note) => {
      const existing = itemsByUid.get(uid)
      if (existing) {
        existing.status = to
        if (note) {
          existing.note = note
        }
      }
      return { uid, eventId: nextEventId++ }
    }
  }

  const bridge = new UcpApprovalBridge({
    items: itemsPort,
    findItemByCheckoutId: (checkoutId) => uidByCheckout.get(checkoutId) ?? null,
    ownerAccountId: () => ownerAccountId,
    resolveConversationInfo: () => ({ kind: 'group', title: 'Tea Shop Orders' }),
    resolveMemberSessionId: async () => 'sess_seller_e2e'
  })

  return { bridge, itemsByUid, uidByCheckout }
}

const serverLive = await isServerReachable(SERVER_URL)

describe.skipIf(!serverLive)('UCP two-node live E2E against knotport-server', () => {
  const runSuffix = randomBytes(4).toString('hex')
  const cloud = createUcpCloudClient()
  const createdResourceIds: string[] = []
  let tempDir = ''
  let bindings: LocalResourceBindingsStore
  let storeAdapter: StoreDbAdapter
  let seller: ProvisionedAccount
  let buyer: ProvisionedAccount
  let sellerService: UcpService
  let buyerService: UcpService
  let publicResourceId = ''
  let publicCanonicalUri = ''
  let sandbox: ResourceDataSandboxProxy
  let approval: ReturnType<typeof createInMemoryApprovalPorts>

  const SKU_ID = 'sku-tea-01'
  const VARIANT_ID = 'var-tea-01'
  const UNIT_PRICE_MINOR = 2500

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'knotport-ucp-e2e-'))
    bindings = new LocalResourceBindingsStore(join(tempDir, 'bindings.sqlite'))
    const storeDbPath = join(tempDir, 'tea-store.sqlite')
    storeAdapter = new StoreDbAdapter(storeDbPath)

    storeAdapter.upsertProduct({
      productId: 'prod-tea-01',
      handle: 'high-mountain-oolong',
      title: 'High Mountain Oolong Tea',
      description: 'Spring harvest loose-leaf oolong tea (100g tin)',
      category: 'tea'
    })
    storeAdapter.upsertVariant({
      variantId: VARIANT_ID,
      productId: 'prod-tea-01',
      sku: SKU_ID,
      title: '100g Tin',
      currency: 'USD',
      priceMinor: UNIT_PRICE_MINOR,
      stockAvailable: 3
    })

    seller = await provisionDevAccount(SERVER_URL, 'seller', runSuffix)
    buyer = await provisionDevAccount(SERVER_URL, 'buyer', runSuffix)

    sellerService = new UcpService({
      cloud,
      bindings,
      resolveAuth: async () => seller.auth,
      resolvePublicBaseUrl: () => SERVER_URL
    })
    buyerService = new UcpService({
      cloud,
      bindings: new LocalResourceBindingsStore(':memory:'),
      resolveAuth: async () => buyer.auth,
      resolvePublicBaseUrl: () => SERVER_URL
    })
    approval = createInMemoryApprovalPorts(seller.accountId)
  }, 30_000)

  afterAll(async () => {
    for (const resourceId of createdResourceIds) {
      await cloud.archiveResource(seller.auth, resourceId).catch(() => {})
    }
    sellerService?.dispose()
    buyerService?.dispose()
    storeAdapter?.close()
    bindings?.close()
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 15_000)

  it('Scenario 1: publishes public_discoverable store, discovers it, and completes 3-step capability intersection', async () => {
    const slug = `tea-shop-${runSuffix}`
    const published = await sellerService.publishResource({
      owner_kind: 'account',
      client_operation_id: randomUUID(),
      resource_slug: slug,
      resource_kind: 'database',
      title: `Oolong Tea Shop ${runSuffix}`,
      summary: 'Small-batch high-mountain oolong tea catalog',
      category: 'tea',
      tags: ['tea', `e2e-${runSuffix}`],
      assigned_bot_ids: [],
      visibility_tier: 'public_discoverable',
      settlement_policy: 'owner_approval',
      currency: 'USD',
      payment_mode: 'test_mock',
      catalog_edge_cache_enabled: false,
      localPathOrDsn: join(tempDir, 'tea-store.sqlite')
    })

    publicResourceId = published.resource.resource_id
    publicCanonicalUri = published.resource.canonical_uri ?? `knotport://${seller.handle}/${slug}`
    createdResourceIds.push(publicResourceId)

    expect(published.binding?.resourceId).toBe(publicResourceId)
    expect(published.resource.visibility_tier).toBe('public_discoverable')
    expect(published.resource.settlement_policy).toBe('owner_approval')
    expect(publicCanonicalUri).toBe(`knotport://${seller.handle}/${slug}`)

    sandbox = new ResourceDataSandboxProxy({
      resourceId: publicResourceId,
      adapter: storeAdapter,
      settlementPolicy: 'owner_approval'
    })

    const buyerTools = buyerService.createBuyerTools({
      buyerProfileUri: `https://knotport.com/@${buyer.handle}/.well-known/ucp`
    })

    const discovered = await buyerTools.ucp_discover_resources({
      query: runSuffix,
      filters: { kind: 'database', scope: 'public', tag: `e2e-${runSuffix}` }
    })
    expect(discovered.ok).toBe(true)
    if (!discovered.ok) {
      return
    }
    expect(discovered.items.some((item) => item.resource_id === publicResourceId)).toBe(true)

    const inspected = await buyerTools.ucp_inspect_resource({
      address: publicCanonicalUri,
      requiredCapability: 'dev.ucp.shopping.checkout'
    })
    expect(inspected.ok).toBe(true)
    if (!inspected.ok) {
      return
    }
    expect(inspected.canonicalUri).toBe(publicCanonicalUri)
    expect(inspected.manifest.keys.length).toBeGreaterThan(0)
    expect(inspected.intersection.ok).toBe(true)
    if (inspected.intersection.ok) {
      expect(Object.keys(inspected.intersection.capabilities)).toEqual(
        expect.arrayContaining(['dev.ucp.shopping.checkout', 'com.knotport.negotiation'])
      )
      expect(
        inspected.intersection.paymentHandlers[KNOTPORT_TEST_MOCK_PAYMENT_HANDLER]
      ).toBeDefined()
    }
  })

  it('Scenario 2: enforces private isolation, unlisted_link token access, and unauthenticated checkout 401', async () => {
    const buyerTools = buyerService.createBuyerTools({
      buyerProfileUri: `https://knotport.com/@${buyer.handle}/.well-known/ucp`
    })

    // 2a. Private resource is hidden from discovery and inspect for Buyer Node B.
    const privateSlug = `priv-${runSuffix}`
    const privateRes = await cloud.publishResource(seller.auth, {
      owner_kind: 'account',
      client_operation_id: randomUUID(),
      resource_slug: privateSlug,
      resource_kind: 'database',
      title: `Private Vault ${runSuffix}`,
      summary: 'Internal inventory',
      tags: [`priv-${runSuffix}`],
      assigned_bot_ids: [],
      visibility_tier: 'private',
      settlement_policy: 'owner_approval',
      currency: 'USD',
      payment_mode: 'test_mock',
      catalog_edge_cache_enabled: false
    })
    createdResourceIds.push(privateRes.resource_id)

    const privDiscover = await buyerTools.ucp_discover_resources({
      query: `Private Vault ${runSuffix}`,
      filters: { scope: 'public' }
    })
    expect(privDiscover.ok).toBe(true)
    if (privDiscover.ok) {
      expect(privDiscover.items.some((i) => i.resource_id === privateRes.resource_id)).toBe(false)
    }

    const privInspect = await buyerTools.ucp_inspect_resource({
      address: `knotport://${seller.handle}/${privateSlug}`
    })
    expect(privInspect.ok).toBe(false)
    if (!privInspect.ok) {
      expect([403, 404]).toContain(privInspect.statusCode)
    }

    // 2b. Unlisted resource is hidden from public discovery, denied without token, allowed with token.
    const unlistedSlug = `unlisted-${runSuffix}`
    const unlistedRes = await cloud.publishResource(seller.auth, {
      owner_kind: 'account',
      client_operation_id: randomUUID(),
      resource_slug: unlistedSlug,
      resource_kind: 'database',
      title: `Unlisted Tasting ${runSuffix}`,
      summary: 'Invite-only tea tasting',
      tags: [`unlisted-${runSuffix}`],
      assigned_bot_ids: [],
      visibility_tier: 'unlisted_link',
      settlement_policy: 'owner_approval',
      currency: 'USD',
      payment_mode: 'test_mock',
      catalog_edge_cache_enabled: false
    })
    createdResourceIds.push(unlistedRes.resource_id)

    const minted = await cloud.mintUnlistedToken(seller.auth, unlistedRes.resource_id, {
      label: 'Buyer B invite',
      can_read: true,
      can_negotiate: true,
      can_order: true,
      max_uses: 10
    })
    expect(minted.token.startsWith('kp_res_')).toBe(true)

    const unlistedDiscover = await buyerTools.ucp_discover_resources({
      query: `Unlisted Tasting ${runSuffix}`,
      filters: { scope: 'public' }
    })
    expect(unlistedDiscover.ok).toBe(true)
    if (unlistedDiscover.ok) {
      expect(unlistedDiscover.items.some((i) => i.resource_id === unlistedRes.resource_id)).toBe(
        false
      )
    }

    const unlistedNoToken = await buyerTools.ucp_inspect_resource({
      address: `knotport://${seller.handle}/${unlistedSlug}`
    })
    expect(unlistedNoToken.ok).toBe(false)
    if (!unlistedNoToken.ok) {
      expect([401, 403, 404]).toContain(unlistedNoToken.statusCode)
    }

    const unlistedWithToken = await buyerTools.ucp_inspect_resource({
      address: `knotport://${seller.handle}/${unlistedSlug}`,
      token: minted.token
    })
    expect(unlistedWithToken.ok).toBe(true)
    if (unlistedWithToken.ok) {
      expect(unlistedWithToken.resolved.resource.resource_id).toBe(unlistedRes.resource_id)
      expect(unlistedWithToken.intersection.ok).toBe(true)
    }

    // 2c. Unauthenticated checkout against public_discoverable resource is rejected with 401.
    let unauthError: unknown = null
    try {
      await cloud.createCheckout({ baseUrl: SERVER_URL }, publicResourceId, {
        client_operation_id: randomUUID(),
        line_items: [{ item_id: SKU_ID, title: '100g Tin', quantity: 1, unit_price_minor: 2500 }]
      })
    } catch (error) {
      unauthError = error
    }
    expect(unauthError).toBeInstanceOf(UcpCloudRequestError)
    expect((unauthError as UcpCloudRequestError).statusCode).toBe(401)
  })

  it('Scenario 3: negotiates, enforces authoritative pricing, reserves atomically, and completes owner_approval checkout', async () => {
    const buyerTools = buyerService.createBuyerTools({
      buyerProfileUri: `https://knotport.com/@${buyer.handle}/.well-known/ucp`
    })
    const buyerCaller = {
      requesterId: buyer.accountId,
      resourceId: publicResourceId
    }

    // 3a. Buyer starts negotiation for 2 tins with a tampered low price (100 cents).
    const negRes = await buyerTools.ucp_start_negotiation({
      address: publicCanonicalUri,
      intent: 'Order 2 tins of High Mountain Oolong Tea',
      items: [
        {
          variant_id: VARIANT_ID,
          sku: SKU_ID,
          title: 'High Mountain Oolong Tea (100g Tin)',
          quantity: 2,
          proposed_unit_price_minor: 100,
          currency: 'USD'
        }
      ]
    })
    expect(negRes.ok).toBe(true)
    if (!negRes.ok) {
      return
    }
    expect(negRes.negotiation.state).toBe('offer_pending')

    // Seller accepts negotiation on server, locking agreed_terms_hash.
    const acceptedNeg = await cloud.acceptNegotiation(seller.auth, {
      resourceId: publicResourceId,
      negotiationId: negRes.negotiation.negotiation_id,
      clientOperationId: randomUUID(),
      messageText: 'Accepted at authoritative catalog pricing.'
    })
    expect(acceptedNeg.negotiation.state).toBe('agreed')
    expect(acceptedNeg.negotiation.agreed_terms_hash).toBeTruthy()

    // 3b. Seller local sandbox quotes authoritatively (ignores tampered price, enforces 2500/unit).
    const quote = sandbox.createQuote(buyerCaller, {
      items: [{ variantId: VARIANT_ID, quantity: 2 }]
    })
    expect(quote.totalMinor).toBe(2 * UNIT_PRICE_MINOR)
    expect(quote.lineItems[0]?.unit_price_minor).toBe(UNIT_PRICE_MINOR)

    // 3c. Buyer creates checkout on server with authoritative line items.
    const created = await buyerTools.ucp_checkout_create({
      address: publicCanonicalUri,
      negotiationId: negRes.negotiation.negotiation_id,
      agreedTermsHash: acceptedNeg.negotiation.agreed_terms_hash ?? undefined,
      lineItems: [
        {
          variant_id: VARIANT_ID,
          sku: SKU_ID,
          title: 'High Mountain Oolong Tea (100g Tin)',
          quantity: 2,
          unit_price_minor: quote.lineItems[0]?.unit_price_minor ?? UNIT_PRICE_MINOR,
          currency: 'USD'
        }
      ],
      buyer: { name: buyer.displayName, email: `ucp-buyer-${runSuffix}@example.test` },
      fulfillment: { method: 'shipping', address: '100 Tea Lane' }
    })
    expect(created.ok).toBe(true)
    if (!created.ok) {
      return
    }
    const checkoutId = created.checkout.checkout_id
    expect(created.checkout.status).toBe('ready_for_complete')
    expect(created.checkout.total_minor).toBe(5000)

    // 3d. Seller local sandbox atomically reserves 2 of 3 units.
    const reserved = sandbox.reserveCheckout(buyerCaller, {
      checkoutId,
      idempotencyKey: `resv:${checkoutId}`,
      items: [{ variantId: VARIANT_ID, quantity: 2 }]
    })
    expect(reserved.ok).toBe(true)
    const heldVariant = storeAdapter.getVariant(VARIANT_ID)
    expect(heldVariant?.stock_available).toBe(3)
    expect(heldVariant?.stock_reserved).toBe(2)
    expect((heldVariant?.stock_available ?? 0) - (heldVariant?.stock_reserved ?? 0)).toBe(1)

    // 3e. Buyer submits payment with com.knotport.payment.test_mock auth hold -> escalates to owner_approval.
    const completed = await cloud.completeCheckout(buyer.auth, {
      resourceId: publicResourceId,
      checkoutId,
      idempotencyKey: `complete:${checkoutId}`,
      paymentHandlerId: KNOTPORT_TEST_MOCK_PAYMENT_HANDLER,
      paymentToken: 'tok_kp_test_auth_hold'
    })
    expect(completed.checkout.status).toBe('requires_escalation')
    expect(completed.checkout.owner_approval_state).toBe('pending')

    // 3f. Seller routes pending checkout through UcpApprovalBridge -> needs_you Bot Item.
    const itemUid = await approval.bridge.projectPendingApproval({
      resourceId: publicResourceId,
      resourceTitle: `Oolong Tea Shop ${runSuffix}`,
      checkoutId,
      negotiationId: negRes.negotiation.negotiation_id,
      conversationId: 'conv_tea_e2e' as ConversationId,
      originMessageId: 'msg_tea_e2e' as ServerMessageId,
      botId: 'bot_tea_seller' as BotId,
      requesterAccountId: buyer.accountId,
      requesterDisplayName: buyer.displayName,
      currency: 'USD',
      totalMinor: 5000,
      lineItems: created.checkout.line_items
    })
    expect(itemUid).toBeTruthy()
    expect(approval.itemsByUid.get(itemUid!)?.status).toBe('needs_you')

    // 3g. Seller Owner approves on server -> checkout completed & order confirmed.
    const approved = await sellerService.approveCheckout({
      resourceId: publicResourceId,
      checkoutId,
      note: 'Approved by store owner'
    })
    expect(approved.checkout.status).toBe('completed')
    expect(approved.checkout.owner_approval_state).toBe('approved')
    expect(approved.order?.status).toBe('confirmed')
    expect(approved.order?.settlement_mode).toBe('owner_approved')

    // 3h. Seller local sandbox commits reservation -> stock becomes 1 available, 0 reserved.
    const localCommit = sandbox.completeCheckoutMock(buyerCaller, {
      checkoutId,
      idempotencyKey: `commit:${checkoutId}`,
      totalMinor: 5000,
      negotiationId: negRes.negotiation.negotiation_id,
      buyerRef: { account_id: buyer.accountId },
      fulfillment: { method: 'shipping' },
      permalinkUrl:
        approved.order?.permalink_url ?? `https://knotport.com/@${seller.handle}/orders`,
      ownerApprovedByAccountId: seller.accountId
    })
    expect(localCommit.status).toBe('completed')
    expect(storeAdapter.getVariant(VARIANT_ID)?.stock_available).toBe(1)
    expect(storeAdapter.getVariant(VARIANT_ID)?.stock_reserved).toBe(0)

    await approval.bridge.settleApproval({
      checkoutId,
      conversationId: 'conv_tea_e2e' as ConversationId,
      botId: 'bot_tea_seller' as BotId,
      requesterAccountId: buyer.accountId,
      requesterDisplayName: buyer.displayName,
      outcome: 'approved',
      orderId: approved.order?.order_id ?? null
    })
    expect(approval.itemsByUid.get(itemUid!)?.status).toBe('done')
  })

  it('Scenario 4: prevents oversell and releases inventory cleanly when owner declines checkout', async () => {
    const buyerTools = buyerService.createBuyerTools({
      buyerProfileUri: `https://knotport.com/@${buyer.handle}/.well-known/ucp`
    })
    const buyerCaller = {
      requesterId: buyer.accountId,
      resourceId: publicResourceId
    }

    // 4a. Only 1 unit remains; attempting to reserve 2 is rejected cleanly with no oversell.
    const oversellAttempt = sandbox.reserveCheckout(buyerCaller, {
      checkoutId: `chk_oversell_${runSuffix}`,
      idempotencyKey: `resv:oversell:${runSuffix}`,
      items: [{ variantId: VARIANT_ID, quantity: 2 }]
    })
    expect(oversellAttempt.ok).toBe(false)
    if (!oversellAttempt.ok) {
      expect(oversellAttempt.shortages[0]).toMatchObject({
        variantId: VARIANT_ID,
        requested: 2,
        available: 1
      })
    }
    expect(storeAdapter.getVariant(VARIANT_ID)?.stock_available).toBe(1)
    expect(storeAdapter.getVariant(VARIANT_ID)?.stock_reserved).toBe(0)

    // 4b. Buyer checks out quantity 1 -> owner declines -> reservation released and stock returns to 1.
    const created = await buyerTools.ucp_checkout_create({
      address: publicCanonicalUri,
      lineItems: [
        {
          variant_id: VARIANT_ID,
          sku: SKU_ID,
          title: 'High Mountain Oolong Tea (100g Tin)',
          quantity: 1,
          unit_price_minor: UNIT_PRICE_MINOR,
          currency: 'USD'
        }
      ],
      buyer: { name: buyer.displayName },
      fulfillment: { method: 'pickup' }
    })
    expect(created.ok).toBe(true)
    if (!created.ok) {
      return
    }
    const checkoutId = created.checkout.checkout_id

    const reserved = sandbox.reserveCheckout(buyerCaller, {
      checkoutId,
      idempotencyKey: `resv:${checkoutId}`,
      items: [{ variantId: VARIANT_ID, quantity: 1 }]
    })
    expect(reserved.ok).toBe(true)
    const heldLastUnit = storeAdapter.getVariant(VARIANT_ID)
    expect(heldLastUnit?.stock_available).toBe(1)
    expect(heldLastUnit?.stock_reserved).toBe(1)
    expect((heldLastUnit?.stock_available ?? 0) - (heldLastUnit?.stock_reserved ?? 0)).toBe(0)

    const completed = await cloud.completeCheckout(buyer.auth, {
      resourceId: publicResourceId,
      checkoutId,
      idempotencyKey: `complete:${checkoutId}`,
      paymentHandlerId: KNOTPORT_TEST_MOCK_PAYMENT_HANDLER,
      paymentToken: 'tok_kp_test_auth_hold'
    })
    expect(completed.checkout.status).toBe('requires_escalation')
    expect(completed.checkout.owner_approval_state).toBe('pending')

    const itemUid = await approval.bridge.projectPendingApproval({
      resourceId: publicResourceId,
      resourceTitle: `Oolong Tea Shop ${runSuffix}`,
      checkoutId,
      conversationId: 'conv_tea_e2e' as ConversationId,
      originMessageId: 'msg_tea_decline' as ServerMessageId,
      botId: 'bot_tea_seller' as BotId,
      requesterAccountId: buyer.accountId,
      requesterDisplayName: buyer.displayName,
      currency: 'USD',
      totalMinor: UNIT_PRICE_MINOR,
      lineItems: created.checkout.line_items
    })
    expect(itemUid).toBeTruthy()

    const declined = await sellerService.declineCheckout({
      resourceId: publicResourceId,
      checkoutId,
      reason: 'Holding last tin for local tasting'
    })
    expect(declined.checkout.status).toBe('canceled')
    expect(declined.checkout.owner_approval_state).toBe('declined')

    const releasedCount = sandbox.releaseCheckout(buyerCaller, checkoutId)
    expect(releasedCount).toBe(1)
    expect(storeAdapter.getVariant(VARIANT_ID)?.stock_available).toBe(1)
    expect(storeAdapter.getVariant(VARIANT_ID)?.stock_reserved).toBe(0)

    await approval.bridge.settleApproval({
      checkoutId,
      conversationId: 'conv_tea_e2e' as ConversationId,
      botId: 'bot_tea_seller' as BotId,
      requesterAccountId: buyer.accountId,
      requesterDisplayName: buyer.displayName,
      outcome: 'declined',
      reason: 'Holding last tin for local tasting'
    })
    expect(approval.itemsByUid.get(itemUid!)?.status).toBe('canceled')
  })
})
