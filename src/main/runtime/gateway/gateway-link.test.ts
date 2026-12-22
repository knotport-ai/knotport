import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket, { WebSocketServer } from 'ws'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GATEWAY_LINK_KEEPALIVE_MS,
  GATEWAY_LINK_LOCAL_HEADER,
  gatewayLinkBaseUrl
} from '../../../shared/gateway/gateway-link-v1'
import { GatewayLinkOrigin } from './gateway-link-origin'
import { GatewayLinkRelay } from './gateway-link-relay'
import { GatewayLinkStore } from './gateway-link-store'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

const listen = (server: Server): Promise<number> =>
  new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port))
  )

const until = async (check: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 200 && !check(); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  expect(check()).toBe(true)
}

async function setup(connectedPhones: () => number = () => 0) {
  const dir = await mkdtemp(join(tmpdir(), 'gateway-link-'))
  // A relay may still be finishing its last atomic link-state write when the sockets close.
  cleanups.push(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 }))

  // The cloud gateway: any listener that hands link upgrades to the relay.
  const relayGatewayId = randomUUID()
  const relayStore = new GatewayLinkStore(join(dir, 'relay.json'))
  const publicRelay = { open: false }
  const newRelay = (): GatewayLinkRelay =>
    new GatewayLinkRelay({
      store: relayStore,
      descriptor: async () => ({ gatewayId: relayGatewayId, displayLabel: 'Cloud' }),
      maxPayload: 1024 * 1024,
      now: Date.now,
      connectedPhones,
      publicLinks: publicRelay.open
    })
  let relay = newRelay()
  const cloud = createServer()
  cloud.on('upgrade', (request, socket, head) => relay.handleUpgrade(request, socket, head))
  const cloudPort = await listen(cloud)
  cleanups.push(() => {
    relay.close()
    cloud.closeAllConnections()
    cloud.close()
  })

  // The computer's own listener: echoes, and records the header that marks a linked phone.
  const marks: (string | undefined)[] = []
  const local = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((resolve) => local.once('listening', resolve))
  local.on('connection', (socket, request) => {
    const mark = request.headers[GATEWAY_LINK_LOCAL_HEADER]
    marks.push(typeof mark === 'string' ? mark : undefined)
    socket.on('message', (data, binary) => socket.send(data, { binary }))
  })
  cleanups.push(() => {
    for (const client of local.clients) {
      client.terminate()
    }
    local.close()
  })

  const newOrigin = (gatewayId = originGatewayId, publicUrl?: () => string): GatewayLinkOrigin => {
    const origin = new GatewayLinkOrigin({
      store: new GatewayLinkStore(
        join(dir, gatewayId === originGatewayId ? 'origin.json' : gatewayId)
      ),
      descriptor: async () => ({ gatewayId, displayLabel: 'Computer' }),
      localEndpoint: () => `ws://127.0.0.1:${(local.address() as AddressInfo).port}`,
      maxPayload: 1024 * 1024,
      now: Date.now,
      changed: () => {},
      publicUrl
    })
    cleanups.push(() => origin.close())
    return origin
  }
  const originGatewayId = randomUUID()
  return {
    address: `ws://127.0.0.1:${cloudPort}`,
    relay: () => relay,
    relayStore: () => relayStore,
    openToPublic: () => {
      publicRelay.open = true
      relay.close()
      relay = newRelay()
    },
    closeToPublic: () => {
      publicRelay.open = false
      relay.close()
      relay = newRelay()
    },
    restartRelay: (nextGatewayId?: string) => {
      relay.close()
      relay = new GatewayLinkRelay({
        store: relayStore,
        descriptor: async () => ({
          gatewayId: nextGatewayId ?? relayGatewayId,
          displayLabel: 'Cloud'
        }),
        maxPayload: 1024 * 1024,
        now: Date.now,
        connectedPhones,
        publicLinks: publicRelay.open
      })
    },
    stopRelay: () => {
      relay.close()
      cloud.closeAllConnections()
      cloud.close()
    },
    newOrigin,
    originStore: () => new GatewayLinkStore(join(dir, 'origin.json')),
    marks
  }
}

const phone = (endpoint: string): Promise<WebSocket> =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(endpoint)
    cleanups.push(() => socket.terminate())
    socket.once('open', () => resolve(socket))
    socket.once('error', reject)
  })

const reply = (socket: WebSocket): Promise<{ data: Buffer; binary: boolean }> =>
  new Promise((resolve) =>
    socket.once('message', (data, binary) => resolve({ data: data as Buffer, binary }))
  )

describe('gateway link', () => {
  it('dials no gateway until the owner enters one, then remembers it', async () => {
    const { address, openToPublic, newOrigin } = await setup()
    openToPublic()
    const origin = newOrigin()
    await origin.start()
    await origin.ensureRoute(2_000)
    expect(origin.status()).toMatchObject({ publicAccess: false, publicUrl: null, link: null })
    await expect(origin.setPublic(true)).rejects.toThrow(/address of a gateway/)

    await origin.setPublic(true, address)
    expect(origin.status()).toMatchObject({
      publicUrl: address,
      link: { url: address, open: true, connected: true }
    })
    await origin.setPublic(false)
    await origin.ensureRoute(2_000)
    expect(origin.status()).toMatchObject({ publicAccess: false, publicUrl: address, link: null })
    await origin.setPublic(true)
    expect(origin.status()).toMatchObject({ link: { url: address, connected: true } })
  })

  it('keeps the working address when a new one cannot be used', async () => {
    const { address, openToPublic, newOrigin } = await setup()
    openToPublic()
    const origin = newOrigin()
    await origin.setPublic(true, address)
    await expect(origin.setPublic(true, 'ws://127.0.0.1:9')).rejects.toThrow()
    expect(origin.status()).toMatchObject({ publicAccess: true, publicUrl: address })
    await until(() => {
      const status = origin.status()
      return status.role === 'origin' && status.link?.connected === true
    })
  })

  it('drops an enrollment at an address the owner never chose', async () => {
    const { address, openToPublic, newOrigin, originStore } = await setup()
    openToPublic()
    const first = newOrigin()
    await first.setPublic(true, address)
    first.close()
    await originStore().update((state) => ({ ...state, publicUrl: undefined }))
    const origin = newOrigin()
    await origin.start()
    expect(origin.status()).toMatchObject({ publicAccess: false, link: null })
  })

  it('carries a computer with internet access on, but gives it no way into the gateway', async () => {
    const { address, relay, openToPublic, newOrigin, marks } = await setup()
    const origin = newOrigin()
    // A gateway that takes only linked computers turns this one away.
    await expect(origin.setPublic(true, address)).rejects.toThrow(/link code/)
    openToPublic()
    const status = await origin.setPublic(true, address)
    expect(status).toMatchObject({ role: 'origin', publicAccess: true, link: { open: true } })

    const socket = await phone(origin.tunnelEndpoint()!)
    socket.send('hello')
    expect((await reply(socket)).data.toString()).toBe('hello')
    expect(marks).toHaveLength(1)
    expect(marks[0]).toBeTruthy()
    // Public links do not show in the owner's list.
    expect(await relay().status()).toEqual({ role: 'relay', links: [] })

    const off = await origin.setPublic(false)
    expect(off).toMatchObject({ role: 'origin', publicAccess: false, link: null })
    expect(origin.tunnelEndpoint()).toBeUndefined()
  })

  it('turns away computers that came without a code once the gateway stops taking them', async () => {
    const { address, openToPublic, closeToPublic, newOrigin } = await setup()
    openToPublic()
    const origin = newOrigin()
    await origin.setPublic(true, address)
    closeToPublic()
    await until(() => {
      const status = origin.status()
      return status.role === 'origin' && /link code/.test(status.link?.lastError ?? '')
    })
    expect(origin.status()).toMatchObject({ link: { connected: false } })
  })

  it('tells a phone about a replacement and asks what to do with an unused gateway', async () => {
    const old = await setup()
    const next = await setup()
    const origin = old.newOrigin()
    await origin.join((await old.relay().offer(old.address)).code)
    const previous = origin.forPhones().cloudGateway!
    const oldTunnel = origin.tunnelEndpoint()!
    await origin.join((await next.relay().offer(next.address)).code)
    const current = origin.forPhones().cloudGateway!

    expect(current.gatewayId).not.toBe(previous.gatewayId)
    const previousRoute = { gatewayId: previous.gatewayId, label: previous.label }
    expect(origin.forPhones().formerGateways).toEqual([{ ...previousRoute, state: 'asking' }])
    expect(current.connected).toBe(true)
    // Phones still using the former tunnel can learn the replacement over their current route.
    const socket = await phone(oldTunnel)
    socket.send('still connected')
    expect((await reply(socket)).data.toString()).toBe('still connected')
    await expect(
      origin.settle(previous.gatewayId, 'remove', { admit: () => false })
    ).rejects.toThrow()
    await origin.settle(previous.gatewayId, 'keep')
    expect(origin.forPhones().formerGateways).toMatchObject([
      { gatewayId: previous.gatewayId, state: 'kept' }
    ])

    await origin.settle(previous.gatewayId, 'remove')
    expect(origin.forPhones().formerGateways).toEqual([
      { gatewayId: previous.gatewayId, state: 'removed' }
    ])
    await origin.settle(previous.gatewayId, 'remove')
  })

  it('saves a new gateway across restarts without changing the current route', async () => {
    const first = await setup()
    const extra = await setup()
    const origin = first.newOrigin()
    await origin.join((await first.relay().offer(first.address)).code)
    const current = origin.forPhones().cloudGateway!
    const endpoint = origin.tunnelEndpoint()

    await origin.join((await extra.relay().offer(extra.address)).code, false)
    expect(origin.tunnelEndpoint()).toBe(endpoint)
    const [saved] = origin.forPhones().formerGateways!
    expect(saved.state).toBe('kept')
    expect(saved.gatewayId).not.toBe(current.gatewayId)
    origin.close()

    const restored = first.newOrigin()
    await restored.start()
    expect(restored.forPhones().cloudGateway?.gatewayId).toBe(current.gatewayId)
    expect(restored.forPhones().formerGateways).toEqual([saved])
    await restored.use(saved.gatewayId)
    expect(restored.forPhones().cloudGateway).toMatchObject({
      gatewayId: saved.gatewayId,
      connected: true
    })
    expect(restored.forPhones().formerGateways).toMatchObject([{ gatewayId: current.gatewayId }])
  })

  it('lets the desktop disconnect or remove the current gateway without unlinking other computers', async () => {
    const { address, relay, newOrigin } = await setup()
    const origin = newOrigin()
    const other = newOrigin(randomUUID())
    await origin.join((await relay().offer(address)).code)
    await other.join((await relay().offer(address)).code)
    const { gatewayId } = origin.forPhones().cloudGateway!
    await expect(origin.settle(gatewayId, 'remove')).rejects.toThrow(/no longer saved/)

    await origin.settle(gatewayId, 'keep', { includeCurrent: true })
    expect(origin.forPhones()).toMatchObject({
      cloudGateway: null,
      formerGateways: [{ gatewayId, state: 'kept' }]
    })
    await origin.use(gatewayId)
    await origin.settle(gatewayId, 'remove', { includeCurrent: true })
    expect(origin.forPhones()).toEqual({
      cloudGateway: null,
      formerGateways: [{ gatewayId, state: 'removed' }]
    })
    await expect(origin.use(gatewayId)).rejects.toThrow(/no longer saved/)
    const socket = await phone(other.tunnelEndpoint()!)
    socket.send('other computer still connected')
    expect((await reply(socket)).data.toString()).toBe('other computer still connected')
  })

  it('keeps a former gateway when other computers or phones still use it', async () => {
    const old = await setup(() => 1)
    const next = await setup()
    const origin = old.newOrigin()
    const other = old.newOrigin(randomUUID())
    await origin.join((await old.relay().offer(old.address)).code)
    await other.join((await old.relay().offer(old.address)).code)
    const previous = origin.forPhones().cloudGateway!

    await origin.join((await next.relay().offer(next.address)).code)

    expect(origin.forPhones().formerGateways).toMatchObject([
      { gatewayId: previous.gatewayId, state: 'kept' }
    ])
    expect(origin.status()).toMatchObject({
      former: [{ gatewayId: previous.gatewayId, otherComputers: 1, otherPhones: 1 }]
    })
    expect(other.forPhones().cloudGateway).toMatchObject({
      gatewayId: previous.gatewayId,
      connected: true
    })
  })

  it('carries a phone to the linked computer and keeps text and binary frames apart', async () => {
    const { address, relay, newOrigin, marks } = await setup()
    const origin = newOrigin()
    const { code } = await relay().offer(address)
    const status = await origin.join(code)
    expect(status).toMatchObject({ role: 'origin', link: { connected: true, relayLabel: 'Cloud' } })

    const endpoint = origin.tunnelEndpoint()
    expect(endpoint).toContain('/gateway-link/v1/tunnel/')
    const socket = await phone(endpoint!)

    socket.send('hello')
    const text = await reply(socket)
    expect(text.binary).toBe(false)
    expect(text.data.toString()).toBe('hello')

    socket.send(Buffer.from([0, 1, 2, 255]))
    const binary = await reply(socket)
    expect(binary.binary).toBe(true)
    expect([...binary.data]).toEqual([0, 1, 2, 255])

    expect(marks).toHaveLength(1)
    expect(marks[0]).toBeTruthy()
    expect(await relay().status()).toMatchObject({
      role: 'relay',
      links: [{ displayLabel: 'Computer', connected: true, phones: 1 }]
    })
  })

  it('accepts a link code once and refuses unknown tunnel addresses', async () => {
    const { address, relay, newOrigin } = await setup()
    const { code } = await relay().offer(address)
    await newOrigin().join(code)
    await expect(newOrigin().join(code)).rejects.toThrow(/expired or was already used/)
    await expect(phone(`${address}/gateway-link/v1/tunnel/${'x'.repeat(43)}`)).rejects.toThrow()
  })

  it('reconnects with the stored link after the cloud gateway restarts', async () => {
    const { address, relay, restartRelay, newOrigin } = await setup()
    const first = newOrigin()
    await first.join((await relay().offer(address)).code)
    const endpoint = first.tunnelEndpoint()
    first.close()

    restartRelay()
    const second = newOrigin()
    await second.start()
    await until(() => second.status().role === 'origin' && second.tunnelEndpoint() === endpoint)
    const status = second.status()
    await until(() => status.role === 'origin' && second.status().role === 'origin')
    await until(() => {
      const now = second.status()
      return now.role === 'origin' && now.link?.connected === true
    })

    const socket = await phone(endpoint!)
    socket.send('again')
    expect((await reply(socket)).data.toString()).toBe('again')
  })

  it('stops carrying phones once the computer leaves the link', async () => {
    const { address, relay, newOrigin, originStore } = await setup()
    const origin = newOrigin()
    await origin.join((await relay().offer(address)).code)
    const endpoint = origin.tunnelEndpoint()!
    const socket = await phone(endpoint)
    const closed = new Promise((resolve) => socket.once('close', resolve))

    await origin.leave()
    await closed
    expect(origin.tunnelEndpoint()).toBeUndefined()
    await expect(phone(endpoint)).rejects.toThrow()
    expect(await originStore().read()).toMatchObject({ origin: null, former: [] })
    for (let tries = 0; tries < 50; tries++) {
      const status = await relay().status()
      if (status.role === 'relay' && status.links.length === 0) {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(await relay().status()).toEqual({ role: 'relay', links: [] })
    expect(await relay().remove(undefined)).toEqual({ removed: 0 })
    await expect(phone(endpoint)).rejects.toThrow()
  })

  it('resynchronizes claim on reconnect so phones are not refused with 503', async () => {
    const { address, relay, relayStore, restartRelay, newOrigin } = await setup()
    const origin = newOrigin()
    await origin.join((await relay().offer(address)).code)
    const endpoint = origin.tunnelEndpoint()!

    // Simulate a relay whose persisted entry stayed released across a restart while origin is active.
    await relayStore().update((state) => ({
      ...state,
      relay: state.relay.map((entry) => ({ ...entry, released: true }))
    }))
    restartRelay()
    await until(() => {
      const status = origin.status()
      return status.role === 'origin' && status.link?.connected === true
    })

    // Wait briefly for the post-adopt claim control frame to be processed by the relay.
    let socket: WebSocket | undefined
    for (let tries = 0; tries < 40 && !socket; tries++) {
      try {
        socket = await phone(endpoint)
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
    }
    expect(socket).toBeDefined()
    socket!.send('after-reclaim')
    expect((await reply(socket!)).data.toString()).toBe('after-reclaim')
  })

  it('serializes setPublic with join and refuses post-close handshake commits', async () => {
    const pub = await setup()
    const managed = await setup()
    pub.openToPublic()
    const origin = managed.newOrigin()
    const managedCode = (await managed.relay().offer(managed.address)).code

    const [pubResult, joinResult] = await Promise.allSettled([
      origin.setPublic(true, pub.address),
      origin.join(managedCode)
    ])
    expect(pubResult.status).toBe('fulfilled')
    expect(joinResult.status).toBe('fulfilled')
    // Managed link stays authoritative and saved cleanly without leaked state.
    expect(origin.forPhones().cloudGateway?.connected).toBe(true)
    const persisted = await managed.originStore().read()
    expect(persisted.origin?.url).toBe(managed.address)

    // Closing mid-join does not leave a live connection behind.
    const closingOrigin = managed.newOrigin(randomUUID())
    const secondCode = (await managed.relay().offer(managed.address)).code
    const joining = closingOrigin.join(secondCode)
    closingOrigin.close()
    await expect(joining).rejects.toThrow(/closed/)
    expect(closingOrigin.status()).toMatchObject({ link: null })
  })

  it('forgets the entered address, disconnecting first when it is in use', async () => {
    const { address, openToPublic, newOrigin, originStore } = await setup()
    openToPublic()
    const origin = newOrigin(undefined, () => address)
    await origin.setPublic(true, address)
    expect(origin.status()).toMatchObject({ publicUrl: address, link: { open: true } })

    expect(await origin.clearPublic()).toMatchObject({
      link: null,
      publicAccess: false,
      publicUrl: null,
      former: []
    })
    const saved = await originStore().read()
    expect(saved).toMatchObject({ origin: null, publicAccess: false })
    expect(saved.publicUrl).toBeUndefined()
    await expect(origin.setPublic(true)).rejects.toThrow(/address of a gateway/)

    // Clearing an address that is saved but unused, or none at all, is just as quiet.
    await origin.setPublic(true, address)
    await origin.setPublic(false)
    expect(await origin.clearPublic()).toMatchObject({ link: null, publicUrl: null })
    expect(await origin.clearPublic()).toMatchObject({ link: null, publicUrl: null })

    // An operator's configured address comes back on restart, still switched off.
    origin.close()
    const restarted = newOrigin(undefined, () => address)
    await restarted.start()
    expect(restarted.status()).toMatchObject({ publicUrl: address, publicAccess: false })
  })

  it('keeps a linked gateway when the entered address is cleared', async () => {
    const pub = await setup()
    const managed = await setup()
    pub.openToPublic()
    const origin = managed.newOrigin()
    await origin.setPublic(true, pub.address)
    await origin.join((await managed.relay().offer(managed.address)).code)
    expect(await origin.clearPublic()).toMatchObject({
      link: { url: managed.address },
      publicAccess: false,
      publicUrl: null
    })
  })

  it('switches from a linked gateway to the saved address only once the address answers', async () => {
    const pub = await setup()
    const managed = await setup()
    const origin = managed.newOrigin()
    pub.openToPublic()
    await origin.setPublic(true, pub.address)
    await origin.join((await managed.relay().offer(managed.address)).code)
    const managedId = origin.forPhones().cloudGateway!.gatewayId

    pub.closeToPublic()
    await expect(origin.usePublic()).rejects.toThrow(/link code/)
    expect(origin.status()).toMatchObject({ link: { relayGatewayId: managedId } })

    pub.openToPublic()
    expect(await origin.usePublic()).toMatchObject({
      link: { url: pub.address, open: true },
      publicAccess: true,
      former: [{ gatewayId: managedId }]
    })
    expect(await origin.use(managedId)).toMatchObject({
      link: { relayGatewayId: managedId },
      publicUrl: pub.address,
      former: []
    })
  })

  it('disables hidden public fallback on explicit disconnect or remove of a managed gateway', async () => {
    const pub = await setup()
    const managed = await setup()
    pub.openToPublic()
    const origin = managed.newOrigin()
    await origin.setPublic(true, pub.address)
    await origin.join((await managed.relay().offer(managed.address)).code)
    const managedId = origin.forPhones().cloudGateway!.gatewayId

    await origin.settle(managedId, 'keep', { includeCurrent: true })
    expect(origin.status()).toMatchObject({
      link: null,
      publicAccess: false,
      publicUrl: pub.address,
      former: [{ gatewayId: managedId, state: 'kept' }]
    })
  })

  it('saves a managed link code for the same server while on an open address route', async () => {
    const { address, relay, openToPublic, newOrigin } = await setup()
    openToPublic()
    const origin = newOrigin()
    await origin.setPublic(true, address)
    const openId = origin.forPhones().cloudGateway!.gatewayId

    await origin.join((await relay().offer(address)).code, false)
    expect(origin.status()).toMatchObject({
      link: { relayGatewayId: openId, open: true },
      former: [{ gatewayId: openId, state: 'kept' }]
    })
  })

  it('removes an unreachable former gateway without blocking and reclaims disconnected released relay slots', async () => {
    const old = await setup()
    const next = await setup()
    const origin = old.newOrigin()
    await origin.join((await old.relay().offer(old.address)).code)
    const oldId = origin.forPhones().cloudGateway!.gatewayId
    await origin.settle(oldId, 'keep', { includeCurrent: true })
    old.stopRelay()

    const started = Date.now()
    await origin.settle(oldId, 'remove')
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(origin.forPhones().formerGateways).toEqual([{ gatewayId: oldId, state: 'removed' }])

    // Fill next relay with 8 released disconnected entries; a 9th offer/join still succeeds by reclaiming one.
    const peers: GatewayLinkOrigin[] = []
    for (let i = 0; i < 8; i++) {
      const peer = next.newOrigin(randomUUID())
      await peer.join((await next.relay().offer(next.address)).code, false)
      peers.push(peer)
    }
    const ninth = next.newOrigin(randomUUID())
    const ninthCode = (await next.relay().offer(next.address)).code
    await expect(ninth.join(ninthCode)).resolves.toMatchObject({ link: { connected: true } })
    expect(peers).toHaveLength(8)
  })

  it('refuses switching back to a saved gateway whose identity changed', async () => {
    const { address, relay, restartRelay, newOrigin } = await setup()
    const origin = newOrigin()
    await origin.join((await relay().offer(address)).code)
    const savedId = origin.forPhones().cloudGateway!.gatewayId
    await origin.settle(savedId, 'keep', { includeCurrent: true })

    restartRelay(randomUUID())
    await expect(origin.use(savedId)).rejects.toThrow(/not the saved gateway/)
  })
})

it('requires secure remote gateway addresses and accepts loopback development servers', () => {
  expect(gatewayLinkBaseUrl('ws://gateway.example.com')).toBeNull()
  expect(gatewayLinkBaseUrl('gateway.example.com')).toBe('wss://gateway.example.com')
  for (const address of ['ws://localhost', 'ws://127.0.0.1', 'ws://[::1]']) {
    expect(gatewayLinkBaseUrl(address)).toBe(address)
  }
})

it('keeps custom linking available without a configured public relay', async () => {
  const { relay, address, newOrigin } = await setup()
  const origin = newOrigin()
  await expect(origin.setPublic(true)).rejects.toThrow(/address of a gateway/)
  expect(origin.status()).toMatchObject({ publicAccess: false, link: null })
  await expect(origin.join((await relay().offer(address)).code)).resolves.toMatchObject({
    link: { connected: true }
  })
})

it('reserves remote plain WebSockets for private networks and Tailscale', () => {
  for (const host of [
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.0.2',
    '100.64.1.2',
    '100.127.255.254',
    'node.example.ts.net'
  ]) {
    expect(gatewayLinkBaseUrl(`ws://${host}:8787`)).toBe(`ws://${host}:8787`)
  }
  for (const host of [
    '172.15.0.1',
    '172.32.0.1',
    '100.63.0.1',
    '100.128.0.1',
    'ts.net',
    'node.ts.net.example.com',
    '169.254.0.1',
    'example.com'
  ]) {
    expect(gatewayLinkBaseUrl(`ws://${host}`)).toBeNull()
    expect(gatewayLinkBaseUrl(`wss://${host}`)).toBe(`wss://${host}`)
  }
})

it('starts no desktop probe until an owner enables the configured gateway', async () => {
  const { address, openToPublic, newOrigin } = await setup()
  openToPublic()
  const intervals = vi.spyOn(globalThis, 'setInterval')
  try {
    const origin = newOrigin(undefined, () => address)
    await origin.start()
    expect(origin.status()).toMatchObject({ publicUrl: address, publicAccess: false, link: null })
    expect(intervals).not.toHaveBeenCalledWith(expect.any(Function), GATEWAY_LINK_KEEPALIVE_MS)
    await origin.setPublic(true)
    expect(intervals).toHaveBeenCalledWith(expect.any(Function), GATEWAY_LINK_KEEPALIVE_MS)
    origin.close()
  } finally {
    intervals.mockRestore()
  }
})
