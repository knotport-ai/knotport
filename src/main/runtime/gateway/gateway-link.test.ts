import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket, { WebSocketServer } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import {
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

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'gateway-link-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))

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
      phoneOffer: async (address) => `phone-code-for:${address}`,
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

  const newOrigin = (configured = true): GatewayLinkOrigin => {
    const origin = new GatewayLinkOrigin({
      store: new GatewayLinkStore(join(dir, 'origin.json')),
      descriptor: async () => ({ gatewayId: originGatewayId, displayLabel: 'Computer' }),
      localEndpoint: () => `ws://127.0.0.1:${(local.address() as AddressInfo).port}`,
      maxPayload: 1024 * 1024,
      now: Date.now,
      changed: () => {},
      publicUrl: () => (!configured ? null : `ws://127.0.0.1:${cloudPort}`)
    })
    cleanups.push(() => origin.close())
    return origin
  }
  const originGatewayId = randomUUID()
  return {
    address: `ws://127.0.0.1:${cloudPort}`,
    relay: () => relay,
    openToPublic: () => {
      publicRelay.open = true
      relay.close()
      relay = newRelay()
    },
    restartRelay: () => {
      relay.close()
      relay = newRelay()
    },
    newOrigin,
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
  it('carries a computer with internet access on, but gives it no way into the gateway', async () => {
    const { relay, openToPublic, newOrigin, marks } = await setup()
    const origin = newOrigin()
    // A gateway that is not a public relay turns the computer away.
    await expect(origin.setPublic(true)).rejects.toThrow(/public relay/)
    openToPublic()
    const status = await origin.setPublic(true)
    expect(status).toMatchObject({ role: 'origin', publicAccess: true, link: { open: true } })

    const socket = await phone(origin.tunnelEndpoint()!)
    socket.send('hello')
    expect((await reply(socket)).data.toString()).toBe('hello')
    expect(marks).toHaveLength(1)
    expect(marks[0]).toBeTruthy()
    // Strangers' computers do not show in the owner's list and cannot ask for a phone code.
    expect(await relay().status()).toEqual({ role: 'relay', links: [] })
    expect(await origin.phoneOffer()).toBeNull()

    const off = await origin.setPublic(false)
    expect(off).toMatchObject({ role: 'origin', publicAccess: false, link: null })
    expect(origin.tunnelEndpoint()).toBeUndefined()
  })

  it('hands the linked computer a phone pairing code for the gateway itself', async () => {
    const { address, relay, newOrigin } = await setup()
    const origin = newOrigin()
    // Not linked yet: nothing to add to a pairing code, and no waiting.
    expect(await origin.phoneOffer()).toBeNull()
    await origin.join((await relay().offer(address)).code)
    expect(await origin.phoneOffer()).toBe(`phone-code-for:${address}`)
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
    const { address, relay, newOrigin } = await setup()
    const origin = newOrigin()
    await origin.join((await relay().offer(address)).code)
    const endpoint = origin.tunnelEndpoint()!
    const socket = await phone(endpoint)
    const closed = new Promise((resolve) => socket.once('close', resolve))

    await origin.leave()
    await closed
    expect(origin.tunnelEndpoint()).toBeUndefined()
    await expect(phone(endpoint)).rejects.toThrow()
    expect(await relay().remove(undefined)).toEqual({ removed: 1 })
    await expect(phone(endpoint)).rejects.toThrow()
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
  const origin = newOrigin(false)
  await expect(origin.setPublic(true)).rejects.toThrow(/No public relay/)
  expect(origin.status()).toMatchObject({ publicAccess: false, link: null })
  await expect(origin.join((await relay().offer(address)).code)).resolves.toMatchObject({
    link: { connected: true }
  })
})
