import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ArtifactSharingDisabledError } from '../../../../../shared/artifacts/artifact-sharing-gate'
import type { RpcContext } from '../../core'

const state = vi.hoisted(() => ({ teamBlocked: false, stagingDir: '' }))
const service = vi.hoisted(() => ({
  approveCheckout: vi.fn(),
  declineCheckout: vi.fn(),
  publishResource: vi.fn(),
  getResource: vi.fn(),
  updateResource: vi.fn(),
  network: vi.fn(),
  localNodeId: vi.fn(() => 'lan_node_1')
}))
const follower = vi.hoisted(() => ({ settle: vi.fn(), resourceOf: vi.fn() }))

vi.mock('../../../../knotport-profiles/cloud-auth/active-team-capabilities', () => ({
  isTeamFeatureBlocked: () => state.teamBlocked
}))
vi.mock('../../../../ucp/ucp-service-slot', () => ({ resolveUcpService: async () => service }))
vi.mock('../../../../ucp/ucp-approval-runtime', () => ({
  currentUcpApprovalFollower: () => follower
}))
vi.mock('../../../../ucp/network-inline-staging', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  networkStagingDir: () => state.stagingDir
}))

import { UCP_METHODS } from './ucp-methods'

function call(
  name: string,
  params: unknown,
  extra: Record<string, unknown> = {}
): Promise<unknown> {
  const method = UCP_METHODS.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`missing ${name}`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the UCP handlers read only runtime.requireStore and caller from the context.
  const context = {
    runtime: { requireStore: () => ({ getSettings: () => ({}) }) },
    caller: { kind: 'desktop' },
    ...extra
  } as unknown as RpcContext
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each case passes params shaped by the method's own params schema.
  const handler = method.handler as unknown as (p: unknown, c: RpcContext) => Promise<unknown>
  return handler(params, context)
}

const BOT_SESSION = {
  caller: {
    kind: 'agent-session',
    principalKind: 'bot',
    botId: 'bot-1',
    sessionId: 'sess-1',
    actsFor: 'owner',
    tainted: false
  }
}

const PUBLISH = {
  owner_kind: 'account',
  client_operation_id: 'op-1',
  resource_slug: 'menu',
  resource_kind: 'page',
  title: 'Menu',
  visibility_tier: 'unlisted_link'
}

beforeEach(() => {
  state.teamBlocked = false
  state.stagingDir = mkdtempSync(join(tmpdir(), 'ucp-methods-staging-'))
  vi.clearAllMocks()
  service.approveCheckout.mockResolvedValue({
    checkout: { checkout_id: 'co_1', order_id: 'ord_1' },
    order: null
  })
  service.declineCheckout.mockResolvedValue({ checkout: { checkout_id: 'co_1' }, order: null })
  service.publishResource.mockResolvedValue({ resource_id: 'res_1' })
  service.updateResource.mockResolvedValue({ resource_id: 'res_1' })
  follower.settle.mockResolvedValue(undefined)
})

afterEach(() => {
  rmSync(state.stagingDir, { recursive: true, force: true })
})

describe('ucp.checkouts.approve and decline', () => {
  it.each(['ucp.checkouts.approve', 'ucp.checkouts.decline'])(
    '%s refuses a Bot or the CLI before reaching the cloud',
    async (name) => {
      const params = { resourceId: 'res_1', checkoutId: 'co_1' }
      await expect(call(name, params, BOT_SESSION)).rejects.toThrow(/Only the owner/)
      await expect(call(name, params, { caller: { kind: 'local-cli' } })).rejects.toThrow(
        /Only the owner/
      )
      expect(service.approveCheckout).not.toHaveBeenCalled()
      expect(service.declineCheckout).not.toHaveBeenCalled()
    }
  )

  it('lets the owner approve and settles the Needs you Item with the order', async () => {
    await call('ucp.checkouts.approve', { resourceId: 'res_1', checkoutId: 'co_1' })
    expect(service.approveCheckout).toHaveBeenCalledWith({
      resourceId: 'res_1',
      checkoutId: 'co_1'
    })
    expect(follower.settle).toHaveBeenCalledWith({
      checkoutId: 'co_1',
      outcome: 'approved',
      orderId: 'ord_1'
    })
  })

  it('keeps the decision when settling the Item fails', async () => {
    follower.settle.mockRejectedValue(new Error('chat gone'))
    await expect(
      call('ucp.checkouts.decline', { resourceId: 'res_1', checkoutId: 'co_1', reason: 'sold out' })
    ).resolves.toMatchObject({ checkout: { checkout_id: 'co_1' } })
    expect(follower.settle).toHaveBeenCalledWith({
      checkoutId: 'co_1',
      outcome: 'declined',
      reason: 'sold out'
    })
  })
})

describe('ucp.resources.publish and update', () => {
  it('refuses a shared visibility while the team blocks sharing', async () => {
    state.teamBlocked = true
    await expect(call('ucp.resources.publish', PUBLISH)).rejects.toThrow(/turned off by your team/)
    await call('ucp.resources.publish', { ...PUBLISH, visibility_tier: 'private' })
    expect(service.publishResource).toHaveBeenCalledTimes(1)
  })

  it('needs the device switch before the CLI publishes publicly', async () => {
    await expect(
      call(
        'ucp.resources.publish',
        { ...PUBLISH, visibility_tier: 'public_discoverable' },
        { caller: { kind: 'local-cli' } }
      )
    ).rejects.toBeInstanceOf(ArtifactSharingDisabledError)
    expect(service.publishResource).not.toHaveBeenCalled()
  })

  it('refuses inline content that carries a credential before staging it', async () => {
    const secret = ['ghp', '0123456789abcdefABCDEF0123456789abcd'].join('_')
    await expect(
      call('ucp.resources.publish', { ...PUBLISH, inlineContent: `token: ${secret}\n` })
    ).rejects.toThrow(/preflight/)
    expect(service.publishResource).not.toHaveBeenCalled()
    expect(readdirSync(state.stagingDir)).toEqual([])
  })

  it('only warns about script in content this machine serves itself', async () => {
    await call('ucp.resources.publish', { ...PUBLISH, inlineContent: '<script>go()</script>\n' })
    expect(service.publishResource).toHaveBeenCalled()
  })

  it('stages inline content in the app staging folder, never the caller cwd', async () => {
    await call('ucp.resources.publish', { ...PUBLISH, inlineContent: '# Menu\n' })
    const sent: unknown = service.publishResource.mock.calls[0]?.[0]
    expect(sent).not.toHaveProperty('inlineContent')
    const staged =
      sent && typeof sent === 'object' && 'localPathOrDsn' in sent
        ? String(sent.localPathOrDsn)
        : ''
    expect(staged.startsWith(state.stagingDir)).toBe(true)
    expect(readFileSync(staged, 'utf8')).toBe('# Menu\n')
    expect(statSync(staged).mode & 0o777).toBe(0o600)
  })

  it('judges an update that keeps visibility by the current one while sharing is blocked', async () => {
    state.teamBlocked = true
    service.getResource.mockResolvedValue({
      resource_id: 'res_1',
      visibility_tier: 'unlisted_link'
    })
    await expect(
      call('ucp.resources.update', { resourceId: 'res_1', patch: { title: 'New' } })
    ).rejects.toThrow(/turned off by your team/)
    service.getResource.mockResolvedValue({ resource_id: 'res_1', visibility_tier: 'private' })
    await call('ucp.resources.update', { resourceId: 'res_1', patch: { title: 'New' } })
    expect(service.updateResource).toHaveBeenCalledWith('res_1', { title: 'New' })
  })

  it('does not read the resource for an update while sharing is allowed', async () => {
    await call('ucp.resources.update', { resourceId: 'res_1', patch: { title: 'New' } })
    expect(service.getResource).not.toHaveBeenCalled()
  })
})

describe('network methods', () => {
  it('refuses a share link while the team blocks sharing', async () => {
    state.teamBlocked = true
    await expect(call('ucp.resources.tokens.create', { resourceId: 'res_1' })).rejects.toThrow(
      /turned off by your team/
    )
    expect(service.network).not.toHaveBeenCalled()
  })

  it('finds the resource of a followed checkout', async () => {
    const getCheckout = vi.fn(async () => ({ checkout: { checkout_id: 'co_1' }, order: null }))
    service.network.mockReturnValue({ getCheckout })
    follower.resourceOf.mockReturnValue('res_9')
    await expect(call('ucp.checkouts.get', { checkoutId: 'co_1' })).resolves.toMatchObject({
      resourceId: 'res_9'
    })
    expect(getCheckout).toHaveBeenCalledWith('res_9', 'co_1')
    follower.resourceOf.mockReturnValue(undefined)
    await expect(call('ucp.checkouts.get', { checkoutId: 'co_2' })).rejects.toThrow(/does not know/)
  })

  it('returns the local node ID from the service', async () => {
    await expect(call('ucp.localNode.get', undefined)).resolves.toEqual({ nodeId: 'lan_node_1' })
  })
})
