import { describe, expect, it, vi } from 'vitest'
import type { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import { registerMobileGatewayHandlers } from './mobile-gateway'

type Handler = (event: unknown, args?: unknown) => Promise<unknown>

function register() {
  const handlers = new Map<string, Handler>()
  const gatewayLink = vi.fn(async () => ({ ok: true }))
  registerMobileGatewayHandlers(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these channels reach only the two members given here.
    { gatewayLink, getE2EEKeypair: () => null } as unknown as KnotportRuntimeRpcServer,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `handle` is called, and the handlers take the plain event below.
    {
      handle: (channel: string, handler: Handler) => void handlers.set(channel, handler)
    } as unknown as Parameters<typeof registerMobileGatewayHandlers>[1],
    { getGatewayServiceUrl: () => null, getUserDataPath: () => '/nonexistent' }
  )
  return {
    gatewayLink,
    invoke: (channel: string, ...rest: [unknown, unknown?]) => handlers.get(channel)!(...rest)
  }
}

const mainFrame = {}
const event = (senderFrame: unknown = mainFrame) => ({
  senderFrame,
  sender: { mainFrame, isDestroyed: () => false, getType: () => 'window' }
})

describe('mobile gateway channels', () => {
  it('passes on clearing and switching to the saved address, and only as plain true', async () => {
    const { gatewayLink, invoke } = register()
    const send = (args: unknown) => invoke('mobile:gatewayLink', event(), args)
    await send({ action: 'public', enabled: false, clear: true })
    await send({ action: 'public', enabled: true, replace: true })
    await send({ action: 'public', enabled: false, clear: 'yes', replace: 1 })
    expect(gatewayLink.mock.calls).toEqual([
      ['gateway.admin.linkPublic', { enabled: false, clear: true }],
      ['gateway.admin.linkPublic', { enabled: true, replace: true }],
      ['gateway.admin.linkPublic', { enabled: false }]
    ])
  })

  it('reads the saved service, or Knotport Gateway while it is being turned on', async () => {
    const { invoke } = register()
    const read = (args?: unknown) => invoke('mobile:gatewayServiceAccount', event(), args)
    expect(await read()).toEqual({ ok: false, reason: 'off' })
    expect(await read({ trying: 'https://elsewhere.example.com' })).toEqual({
      ok: false,
      reason: 'off'
    })
    expect(await read({ trying: 'knotport' })).toEqual({ ok: false, reason: 'signed-out' })
  })

  it('takes a request for more only from the window itself, for a saved service', async () => {
    const { invoke } = register()
    for (const from of [event(), event({})]) {
      expect(await invoke('mobile:requestGatewayAllowance', from)).toEqual({
        ok: false,
        reason: 'off'
      })
    }
  })
})
