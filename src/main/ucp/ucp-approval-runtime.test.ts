import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParsedChatSyncEvent } from '../../shared/conversations/chat-wire'
import { AccountIdSchema } from '../../shared/conversations/people'
import {
  createFilePendingApprovalStore,
  createUcpApprovalFollower,
  currentUcpApprovalFollower,
  type PendingApprovalStore,
  type PendingCheckoutApproval
} from './ucp-approval-runtime'
import type { UcpService } from './ucp-service'

function queuedRun(overrides: Record<string, unknown> = {}): ParsedChatSyncEvent {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the follower reads only these run fields from a queued sync event.
  return {
    kind: 'agent_run.queued',
    run: {
      trigger_kind: 'ucp_checkout_approval',
      resource_id: 'res_1',
      checkout_id: 'co_1',
      negotiation_id: 'neg_1',
      bot_id: 'bot_1',
      owner_account_id: 'acct_owner',
      requester_account_id: 'acct_buyer',
      conversation_id: 'conv_1',
      trigger_message_id: 'msg_1',
      ...overrides
    }
  } as unknown as ParsedChatSyncEvent
}

function memoryStore(): PendingApprovalStore & { saved: Record<string, PendingCheckoutApproval> } {
  const saved: Record<string, PendingCheckoutApproval> = {}
  const store = {
    saved,
    read: vi.fn(async () => store.saved),
    write: vi.fn(async (entries: Record<string, PendingCheckoutApproval>) => {
      store.saved = { ...entries }
    })
  }
  return store
}

const checkout = {
  checkout_id: 'co_1',
  owner_approval_state: 'pending',
  currency: 'usd',
  total_minor: 2_400,
  line_items: [{ variant_id: 'v1', quantity: 2 }],
  negotiation_id: 'neg_1',
  buyer: { display_name: 'Rin' }
}

function setup(state: string = 'pending') {
  const getCheckout = vi.fn(async () => ({
    checkout: { ...checkout, owner_approval_state: state },
    order: null
  }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the follower calls only network().getCheckout and getResource.
  const service = {
    network: () => ({ getCheckout }),
    getResource: vi.fn(async () => ({ title: 'Ceramics shop' }))
  } as unknown as UcpService
  const bridge = {
    projectPendingApproval: vi.fn(async () => 'item_1'),
    settleApproval: vi.fn(async () => undefined)
  }
  const store = memoryStore()
  const follower = createUcpApprovalFollower({
    bridge,
    ownerAccountId: () => AccountIdSchema.parse('acct_owner'),
    isLocalBot: (botId) => botId === 'bot_1',
    resolveService: async () => service,
    store
  })
  return { follower, bridge, store, getCheckout }
}

describe('createUcpApprovalFollower', () => {
  afterEach(() => {
    currentUcpApprovalFollower()?.dispose()
  })

  it('reads no file until it is used', () => {
    const { store } = setup()
    expect(store.read).not.toHaveBeenCalled()
  })

  it('turns a pending checkout of a local bot into a Needs you Item', async () => {
    const { follower, bridge, store } = setup()
    await follower.follow(queuedRun())
    expect(bridge.projectPendingApproval).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceId: 'res_1',
        resourceTitle: 'Ceramics shop',
        checkoutId: 'co_1',
        botId: 'bot_1',
        requesterDisplayName: 'Rin',
        currency: 'usd',
        totalMinor: 2_400
      })
    )
    expect(store.saved.co_1?.resourceId).toBe('res_1')
    await expect(follower.resourceOf('co_1')).resolves.toBe('res_1')
    expect(currentUcpApprovalFollower()).toBe(follower)
  })

  it.each([
    ['another trigger', { trigger_kind: 'ucp_ask' }],
    ['another owner', { owner_account_id: 'acct_other' }],
    ['a bot on another computer', { bot_id: 'bot_remote' }],
    ['a run without a checkout', { checkout_id: null }]
  ])('ignores %s', async (_label, overrides) => {
    const { follower, bridge, getCheckout } = setup()
    await follower.follow(queuedRun(overrides))
    expect(getCheckout).not.toHaveBeenCalled()
    expect(bridge.projectPendingApproval).not.toHaveBeenCalled()
  })

  it('asks nothing for a checkout the owner already decided', async () => {
    const { follower, bridge } = setup('approved')
    await follower.follow(queuedRun())
    expect(bridge.projectPendingApproval).not.toHaveBeenCalled()
  })

  it('settles the Item once and forgets the checkout', async () => {
    const { follower, bridge, store } = setup()
    await follower.follow(queuedRun())
    await follower.settle({ checkoutId: 'co_1', outcome: 'approved', orderId: 'ord_1' })
    expect(bridge.settleApproval).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutId: 'co_1', outcome: 'approved', orderId: 'ord_1' })
    )
    expect(store.saved.co_1).toBeUndefined()
    await follower.settle({ checkoutId: 'co_1', outcome: 'approved' })
    expect(bridge.settleApproval).toHaveBeenCalledTimes(1)
  })

  it('stops being current when disposed', () => {
    const { follower } = setup()
    follower.dispose()
    expect(currentUcpApprovalFollower()).toBeNull()
  })
})

describe('createFilePendingApprovalStore', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ucp-pending-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('round-trips entries in a file only this user reads, and treats a missing file as empty', async () => {
    const path = join(dir, 'nested', 'pending.json')
    const store = createFilePendingApprovalStore(path)
    await expect(store.read()).resolves.toEqual({})
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: plain test strings stand in for the branded conversation, bot and account ids.
    const entry = {
      resourceId: 'res_1',
      conversationId: 'conv_1',
      botId: 'bot_1',
      requesterAccountId: 'acct_buyer',
      requesterDisplayName: 'Rin'
    } as unknown as PendingCheckoutApproval
    await store.write({ co_1: entry })
    await expect(store.read()).resolves.toEqual({ co_1: entry })
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('drops entries that are not pending approvals', async () => {
    const path = join(dir, 'pending.json')
    writeFileSync(path, JSON.stringify({ co_1: { resourceId: 'res_1' }, co_2: 'junk' }))
    await expect(createFilePendingApprovalStore(path).read()).resolves.toEqual({})
  })
})
