import { gatewayLinkRuntime } from '../../gateway/gateway-link-runtime'
import {
  refreshGatewayRoute,
  readGatewayRoute,
  onGatewayRouteChanged
} from '../../gateway/gateway-queue-binding'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { WebSocket, WebSocketServer } from 'ws'
import { expect, it, vi } from 'vitest'
import { createPairedE2EEClientHandshake } from '../../../../shared/remote-runtime/e2ee/paired-e2ee-client-handshake'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import { deriveRelayHostId } from '../../mobile-cloud-relay/director/relay-http-client'
import { GatewayShadowStore } from '../../gateway/gateway-shadow-store'
import { GatewayShadow } from '../../gateway/gateway-shadow'
import { GatewayCommandAuthority } from '../../gateway/gateway-command-authority'
import { KnotportRuntimeService } from '../../knotport-runtime'
import type { MobileSocketTransport } from '../mobile/mobile-socket-wiring'
import { KnotportRuntimeRpcServer } from './runtime-rpc'
import { sendRequest } from './runtime-rpc-test-harness'
import { readRuntimeMetadata } from './runtime-metadata'

const gateway = vi.hoisted(() => ({ reader: vi.fn(), authority: vi.fn() }))
vi.mock('../../gateway/gateway-shadow-runtime', () => ({
  getGatewayShadow: gateway.reader,
  getGatewayCommandAuthority: gateway.authority
}))

/** Substitute the relay carrier, while the host uses its real relay handshake and request admission. */
async function relayCarrier(
  runtime: KnotportRuntimeRpcServer,
  relayHostId: string,
  relayDeviceId: string
) {
  const websocket = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await once(websocket, 'listening')
  const address = websocket.address()
  if (!address || typeof address === 'string') {
    throw new Error('Missing fixture relay listener')
  }
  const transport: MobileSocketTransport = {
    onMessage(handler) {
      websocket.on('connection', (ws) => {
        ws.on('message', (data, binary) => {
          const bytes = Array.isArray(data)
            ? Buffer.concat(data)
            : data instanceof ArrayBuffer
              ? Buffer.from(data)
              : data
          handler(binary ? bytes : bytes.toString('utf8'), () => {}, ws)
        })
      })
    },
    onConnectionClose(handler) {
      websocket.on('connection', (ws) => ws.on('close', () => handler(null, ws, false)))
    },
    setClientId() {},
    terminateClientConnections: () => 0
  }
  const detach = runtime.getMobileSocketWiring()!.attachTransport(transport, () => ({
    transport: 'relay',
    relayHostId,
    relayDeviceId,
    basisConnId: 'fixture-link',
    credentialKind: 'resume'
  }))
  return {
    url: `ws://127.0.0.1:${address.port}`,
    close: async () => {
      for (const client of websocket.clients) {
        client.terminate()
      }
      await new Promise<void>((resolve) => websocket.close(() => resolve()))
      detach()
    }
  }
}

async function socketReply(ws: WebSocket): Promise<string> {
  const [data] = await once(ws, 'message')
  return String(data)
}

it.each(['direct', 'relay'] as const)(
  'admits a keyed phone over the %s carrier and leaves existing permissions after revocation',
  async (carrier) => {
    vi.stubEnv('KNOTPORT_GATEWAY_SHADOW', '1')
    const root = mkdtempSync(join(tmpdir(), 'gateway-transport-'))
    const store = new GatewayShadowStore(join(root, 'gateway.sqlite'))
    const shadow = new GatewayShadow(
      store,
      {
        orchestration: () => [],
        botItems: () => [],
        structuredPrompts: () => [],
        botChats: () => []
      },
      () => {}
    )
    gateway.reader.mockReturnValue(shadow)
    gateway.authority.mockReturnValue(
      new GatewayCommandAuthority({
        claim: async (input) => store.claimCommand(input),
        finish: async (input) => store.finishCommand(input),
        resolution: async (id) => store.decisionResolution(id),
        refresh: async () => {},
        snapshot: () => shadow.snapshot(),
        apply: async () => ({ status: 'refused' })
      })
    )
    const host = new KnotportRuntimeService()
    const runtime = new KnotportRuntimeRpcServer({
      runtime: host,
      userDataPath: root,
      enableWebSocket: true,
      wsPort: 0
    })
    let relay: Awaited<ReturnType<typeof relayCarrier>> | undefined
    let ws: WebSocket | undefined
    try {
      await runtime.start()
      await refreshGatewayRoute(host)
      const changed = vi.fn()
      onGatewayRouteChanged(host, changed)
      expect(readGatewayRoute(host)).toBeUndefined()
      const metadata = readRuntimeMetadata(root)!
      const owner = (method: string, params: unknown) =>
        sendRequest(metadata.transports.find(({ kind }) => kind !== 'websocket')!.endpoint, {
          id: 'owner-call',
          method,
          params,
          authToken: metadata.authToken
        })
      const keypair = runtime.getE2EEKeypair()!
      const relayHostId = deriveRelayHostId(keypair.publicKey)
      const registry = runtime.getDeviceRegistry()!
      const key = nacl.sign.keyPair()
      const offer = registry.addDevice('Fixture pair code')
      const phone = registry.forkDeviceKey(
        offer.deviceId,
        Buffer.from(key.publicKey).toString('base64'),
        'Fixture phone'
      )
      if (carrier === 'relay') {
        registry.setRelayBinding(phone.deviceId, {
          relayHostId,
          relayDeviceId: phone.deviceId,
          ownerIdentityKey: 'fixture-owner'
        })
        relay = await relayCarrier(runtime, relayHostId, phone.deviceId)
      }
      ws = new WebSocket(
        relay?.url ?? metadata.transports.find(({ kind }) => kind === 'websocket')!.endpoint
      )
      await once(ws, 'open')
      const handshake = createPairedE2EEClientHandshake({
        primitives: NODE_PAIRED_E2EE_PRIMITIVES,
        hostPublicKeyB64: keypair.publicKeyB64,
        framing: 'v2',
        transport: carrier,
        ...(carrier === 'relay' ? { relayHostId } : {})
      })
      const exchange = (data: string) => {
        const received = socketReply(ws!)
        ws!.send(data)
        return received
      }
      expect(handshake.acceptReadyText(await exchange(handshake.helloText()))).toBe('accepted')
      const auth = await handshake.sealAuth({
        kind: 'device-key',
        deviceId: phone.deviceId,
        sign: async (bytes) => nacl.sign.detached(bytes, key.secretKey)
      })
      expect(
        handshake.classifyAuthReply(handshake.channel.openText(await exchange(auth))!)
      ).toEqual({ kind: 'authenticated' })
      const parse = (frame: string): unknown => JSON.parse(handshake.channel.openText(frame)!)
      const call = async (method: string, params?: unknown) =>
        parse(
          await exchange(
            handshake.channel.sealText(JSON.stringify({ id: 'phone-call', method, params }))
          )
        )
      expect(await call('gateway.snapshot', { schemaVersion: 1 })).toMatchObject({
        ok: false,
        error: { code: 'gateway_forbidden' }
      })
      expect(readGatewayRoute(host)).toBeUndefined()
      expect(changed).not.toHaveBeenCalled()
      expect(
        await owner('gateway.admin.grant', { schemaVersion: 1, deviceId: phone.deviceId })
      ).toMatchObject({ ok: true, result: { policy: 'owner-phone-v1' } })
      expect(readGatewayRoute(host)?.gatewayId).toBe(store.snapshot().cursor.sourceGatewayId)
      expect(changed).toHaveBeenCalledTimes(1)
      expect(await call('gateway.snapshot', { schemaVersion: 2 })).toMatchObject({
        ok: false,
        error: { code: 'gateway_version_unsupported' }
      })
      expect(await call('gateway.snapshot', { schemaVersion: 1 })).toMatchObject({
        ok: true,
        result: { cursor: store.snapshot().cursor }
      })
      expect(
        await call('gateway.events', { schemaVersion: 1, after: store.snapshot().cursor })
      ).toMatchObject({
        ok: true,
        streaming: true,
        result: { type: 'lease' }
      })
      const ended = socketReply(ws)
      expect(
        await owner('gateway.admin.revoke', { schemaVersion: 1, deviceId: phone.deviceId })
      ).toMatchObject({ ok: true, result: { revoked: true } })
      expect(readGatewayRoute(host)).toBeUndefined()
      expect(changed).toHaveBeenCalledTimes(2)
      expect(parse(await ended)).toMatchObject({ ok: false, error: { code: 'gateway_forbidden' } })
      expect(await call('status.get')).toMatchObject({ ok: true })
    } finally {
      ws?.terminate()
      await relay?.close()
      await runtime.stop()
      shadow.stop()
      rmSync(root, { recursive: true, force: true })
      vi.unstubAllEnvs()
    }
  }
)

it('disposes the link on RPC stop and starts a new one for the same runtime', async () => {
  vi.stubEnv('KNOTPORT_GATEWAY_SHADOW', '1')
  const root = mkdtempSync(join(tmpdir(), 'gateway-restart-'))
  const store = new GatewayShadowStore(join(root, 'gateway.sqlite'))
  const runtime = new KnotportRuntimeService()
  gateway.reader.mockReturnValue({ snapshot: async () => store.snapshot() })
  gateway.authority.mockReturnValue({})
  const create = () =>
    new KnotportRuntimeRpcServer({ runtime, userDataPath: root, enableWebSocket: true, wsPort: 0 })
  let server = create()
  try {
    await server.start()
    await refreshGatewayRoute(runtime)
    const first = gatewayLinkRuntime(runtime)
    expect(first).toBeDefined()
    await server.stop()
    expect(gatewayLinkRuntime(runtime)).toBeUndefined()
    server = create()
    await server.start()
    await refreshGatewayRoute(runtime)
    expect(gatewayLinkRuntime(runtime)).toBeDefined()
    expect(gatewayLinkRuntime(runtime)).not.toBe(first)
  } finally {
    await server.stop()
    store.close()
    rmSync(root, { recursive: true, force: true })
    vi.unstubAllEnvs()
  }
})
