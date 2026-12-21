import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GatewayProbeSchema } from '../../../shared/gateway/gateway-network-v1'
import { DeviceRegistry } from '../rpc/server/pairing/device-registry'
import { toAuthenticatedDevice } from '../rpc/server/pairing/device-principal'
import { createMobileDeviceAuthResolvers } from '../rpc/mobile/mobile-device-auth-resolvers'
import { resolveSocketDeviceKey } from '../rpc/mobile/mobile-socket-device-key'
import { GatewayCommandAuthority } from './gateway-command-authority'
import { GatewayNetworkHost } from './gateway-network-host'
import { GatewayShadowStore } from './gateway-shadow-store'
import { GatewayShadow } from './gateway-shadow'
import { DesktopRelayService } from '../mobile-cloud-relay/desktop-relay-service'
import type { KnotportRuntimeRpcServer } from '../rpc/server/runtime-rpc'
import { PairingSetRoutePolicyParamsSchema } from '../../../shared/remote-runtime/relay/mobile-relay-credential-contract'
import { PAIRING_METHODS } from '../rpc/methods/pairing/pairing'
import { socketPairingRpcContext } from '../rpc/server/runtime-rpc-socket-pairing-context'
import type { KnotportCloudAuthConfig } from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import type { AuthenticatedMobileSocket } from '../rpc/mobile/mobile-socket-wiring'
import type { RpcContext } from '../rpc/core'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) {
    close()
  }
})

async function createProbeFixture() {
  const root = mkdtempSync(join(tmpdir(), 'gateway-route-policy-'))
  const registry = new DeviceRegistry(root)
  const projection = new GatewayShadowStore(join(root, 'projection.sqlite'))
  const shadow = new GatewayShadow(
    projection,
    {
      orchestration: () => null,
      structuredPrompts: () => null,
      sharedBotApprovals: () => null,
      botItems: () => null,
      botChats: () => null
    },
    () => {}
  )
  cleanup.push(() => {
    shadow.stop()
    rmSync(root, { recursive: true, force: true })
  })
  const rawHost = nacl.box.keyPair()
  const keypair = { ...rawHost, publicKeyB64: Buffer.from(rawHost.publicKey).toString('base64') }
  const key = nacl.sign.keyPair()
  const parent = registry.addDevice('Fixture code', 'mobile')
  const phone = registry.forkDeviceKey(
    parent.deviceId,
    Buffer.from(key.publicKey).toString('base64'),
    'Phone'
  )
  registry.updateLastSeen(phone.deviceId)
  const connection = {
    device: toAuthenticatedDevice(registry.getDevice(phone.deviceId)!),
    browser: false,
    signal: new AbortController().signal
  }
  const authority = new GatewayCommandAuthority({
    claim: async (input) => projection.claimCommand(input),
    finish: async (input) => projection.finishCommand(input),
    resolution: async (id) => projection.decisionResolution(id),
    snapshot: () => shadow.snapshot(),
    refresh: async () => {},
    now: () => 1_700_000_000_000,
    apply: async () => ({ status: 'applied' as const, resourceId: 'fixture' })
  })
  const gatewayId = randomUUID()
  const host = new GatewayNetworkHost({
    registry,
    keypair,
    reader: shadow,
    authority,
    now: () => 1_700_000_000_000,
    currentAccount: () => 'fixture-owner',
    displayName: () => 'Studio Mac',
    directEndpoints: () => ['ws://192.168.1.42:7768'],
    linkEndpoint: () => 'wss://home-gw.ts.net/gateway/link/tunnel/tok123',
    cloudGateways: () => ({
      cloudGateway: { gatewayId, label: 'home-gw.ts.net', connected: true },
      formerGateways: []
    }),
    relayAvailable: () => true,
    isServing: () => true
  })
  await host.admin('gateway.admin.grant', { schemaVersion: 1, deviceId: phone.deviceId })
  return { registry, phone, parent, connection, host, keypair, root }
}

describe('gateway.probe & transport enforcement by PhoneRoutePolicy', () => {
  it('filters linkEndpoint and cloudGateway across all 4 policies and emits routeConfig', async () => {
    const { registry, phone, connection, host } = await createProbeFixture()

    registry.setPhoneRoutePolicy(phone.deviceId, 'auto')
    const autoProbe = GatewayProbeSchema.parse(
      await host.phone('gateway.probe', { schemaVersion: 1 }, connection, () => {})
    )
    expect(autoProbe.linkEndpoint).toBe('wss://home-gw.ts.net/gateway/link/tunnel/tok123')
    expect(autoProbe.cloudGateway?.label).toBe('home-gw.ts.net')
    expect(autoProbe.routeConfig).toEqual({
      routePolicy: 'auto',
      hasOwnGateway: true,
      ownGatewayHost: 'home-gw.ts.net',
      relayAvailable: true
    })

    registry.setPhoneRoutePolicy(phone.deviceId, 'own-gateway')
    const ownGwProbe = GatewayProbeSchema.parse(
      await host.phone('gateway.probe', { schemaVersion: 1 }, connection, () => {})
    )
    expect(ownGwProbe.linkEndpoint).toBe('wss://home-gw.ts.net/gateway/link/tunnel/tok123')
    expect(ownGwProbe.cloudGateway?.label).toBe('home-gw.ts.net')
    expect(ownGwProbe.routeConfig?.routePolicy).toBe('own-gateway')

    registry.setPhoneRoutePolicy(phone.deviceId, 'knotport-cloud')
    const cloudProbe = GatewayProbeSchema.parse(
      await host.phone('gateway.probe', { schemaVersion: 1 }, connection, () => {})
    )
    expect(cloudProbe.linkEndpoint).toBeUndefined()
    expect(cloudProbe.cloudGateway).toBeUndefined()
    expect(cloudProbe.routeConfig).toEqual({
      routePolicy: 'knotport-cloud',
      hasOwnGateway: true,
      ownGatewayHost: 'home-gw.ts.net',
      relayAvailable: true
    })

    registry.setPhoneRoutePolicy(phone.deviceId, 'same-network')
    const localProbe = GatewayProbeSchema.parse(
      await host.phone('gateway.probe', { schemaVersion: 1 }, connection, () => {})
    )
    expect(localProbe.linkEndpoint).toBeUndefined()
    expect(localProbe.cloudGateway).toBeUndefined()
    expect(localProbe.routeConfig?.routePolicy).toBe('same-network')
  })

  it('refuses incoming own-gateway and managed-relay sockets when disallowed by device routePolicy', async () => {
    const { registry, phone, parent } = await createProbeFixture()
    const stores = { registry, shares: undefined }

    const gatewayMeta = { transport: 'direct' as const, gatewayLink: true as const }
    const relayMeta = {
      transport: 'relay' as const,
      relayHostId: 'ABCDEFGHIJKLMNOP',
      relayDeviceId: phone.deviceId,
      basisConnId: 'conn-1',
      credentialKind: 'resume' as const
    }
    const lanMeta = { transport: 'direct' as const, sourceClass: 'private' as const }

    registry.setPhoneRoutePolicy(phone.deviceId, 'same-network')
    expect(resolveSocketDeviceKey(stores, phone.deviceId, lanMeta).kind).toBe('found')
    expect(resolveSocketDeviceKey(stores, phone.deviceId, gatewayMeta).kind).toBe('refused')
    expect(resolveSocketDeviceKey(stores, phone.deviceId, relayMeta).kind).toBe('refused')

    registry.setPhoneRoutePolicy(phone.deviceId, 'own-gateway')
    expect(resolveSocketDeviceKey(stores, phone.deviceId, gatewayMeta).kind).toBe('found')
    expect(resolveSocketDeviceKey(stores, phone.deviceId, relayMeta).kind).toBe('refused')

    registry.setPhoneRoutePolicy(phone.deviceId, 'knotport-cloud')
    expect(resolveSocketDeviceKey(stores, phone.deviceId, gatewayMeta).kind).toBe('refused')
    expect(resolveSocketDeviceKey(stores, phone.deviceId, relayMeta).kind).toBe('found')

    // Token auth enforces the same boundary.
    registry.setPhoneRoutePolicy(parent.deviceId, 'same-network')
    const resolvers = createMobileDeviceAuthResolvers(stores, gatewayMeta)
    expect(resolvers.resolveAuthenticatedDevice(parent.token)).toBeNull()
  })

  it('refuses pairing.provisionRelay on same-network and own-gateway with relay_disabled_for_device', async () => {
    const { registry, phone, keypair, root } = await createProbeFixture()
    const fakeRpcStub = {
      getE2EEKeypair: () => keypair,
      getMobileSocketWiring: () => ({}),
      getRelayRevokeOutbox: () => ({ pendingFor: () => [] }),
      getDeviceRegistry: () => registry,
      getBotShareDevices: () => null,
      isRelayClientDevice: () => true,
      readPhoneRouteConfig: async (deviceId: string) => ({
        routeConfig: {
          routePolicy: registry.getPhoneRoutePolicy(deviceId) ?? 'auto',
          hasOwnGateway: true,
          ownGatewayHost: 'home-gw.ts.net',
          relayAvailable: true
        },
        linkEndpoint: null
      })
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub supplies every DesktopRelayService dependency used by provisionRelay/getEndpoints
    const fakeRpc = fakeRpcStub as unknown as KnotportRuntimeRpcServer

    const authConfigStub = {
      authOrigin: 'https://auth.example.com',
      clientId: 'test',
      redirectUri: 'knotport://auth'
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture only exercises local policy gating before any auth HTTP request
    const authConfig = authConfigStub as unknown as KnotportCloudAuthConfig

    const service = new DesktopRelayService({
      authConfig,
      userDataPath: root,
      appVersion: '1.0.0',
      runtimeRpc: fakeRpc,
      onStatus: () => {}
    })
    cleanup.push(() => service.stop())

    const ctx = {
      deviceId: phone.deviceId,
      connectionId: 'conn-1',
      transport: { transport: 'direct' as const }
    }
    const provisionParams = {
      reqId: 'req-1',
      newResumeTokenHash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    }

    registry.setPhoneRoutePolicy(phone.deviceId, 'same-network')
    await expect(service.provisionRelay(ctx, provisionParams)).rejects.toThrow(
      'relay_disabled_for_device'
    )
    expect(await service.getEndpoints(ctx, {})).toMatchObject({
      v: 1,
      relay: null,
      routeConfig: { routePolicy: 'same-network' }
    })

    registry.setPhoneRoutePolicy(phone.deviceId, 'own-gateway')
    await expect(service.provisionRelay(ctx, provisionParams)).rejects.toThrow(
      'relay_disabled_for_device'
    )
    expect(await service.getEndpoints(ctx, {})).toMatchObject({
      v: 1,
      relay: null,
      routeConfig: { routePolicy: 'own-gateway' }
    })
  })

  it('handles pairing.setRoutePolicy RPC even when mobileRelayPairingProvider is null', async () => {
    const method = PAIRING_METHODS.find((m) => m.name === 'pairing.setRoutePolicy')
    expect(method).toBeDefined()
    const setRoutePolicy = vi.fn(async (_deviceId, _connId, params) => ({
      routePolicy: params.routePolicy,
      routeConfig: {
        routePolicy: params.routePolicy,
        hasOwnGateway: true,
        ownGatewayHost: 'home-gw.ts.net',
        relayAvailable: false
      },
      linkEndpoint:
        params.routePolicy === 'own-gateway' || params.routePolicy === 'auto'
          ? 'wss://home-gw.ts.net/gateway/link/tunnel/tok123'
          : null,
      relay: null
    }))
    const socketStub = {
      device: { deviceId: 'phone-1' },
      connectionId: 'conn-1',
      transport: { transport: 'direct' as const }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: socketPairingRpcContext only reads device.deviceId, connectionId, and transport
    const fakeSocket = socketStub as unknown as AuthenticatedMobileSocket
    const pairing = socketPairingRpcContext(null, fakeSocket, { setRoutePolicy })
    expect(pairing).toBeDefined()
    const parsed = PairingSetRoutePolicyParamsSchema.parse({ routePolicy: 'same-network' })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: pairing.setRoutePolicy handler only reads ctx.pairing
    const rpcCtx = { pairing } as unknown as RpcContext
    const result = await method!.handler(parsed, rpcCtx)
    expect(result).toEqual({
      routePolicy: 'same-network',
      routeConfig: {
        routePolicy: 'same-network',
        hasOwnGateway: true,
        ownGatewayHost: 'home-gw.ts.net',
        relayAvailable: false
      },
      linkEndpoint: null,
      relay: null
    })
    expect(setRoutePolicy).toHaveBeenCalledWith('phone-1', 'conn-1', {
      routePolicy: 'same-network'
    })
  })
})
