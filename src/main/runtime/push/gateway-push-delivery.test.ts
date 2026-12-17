import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { setGatewayAlertSource } from '../gateway/gateway-alert-source'
import { gatewayOwnerPrincipal, issueGatewayPhoneGrant } from '../gateway/gateway-phone-grant'
import { KnotportRuntimeService } from '../knotport-runtime'
import { DeviceRegistry } from '../rpc/server/pairing/device-registry'
import { loadOrCreateE2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import { expect, it, vi } from 'vitest'
import { gatewayCoversPush, GatewayPushDelivery } from './gateway-push-delivery'

it('selects only covered task completions and owner task notices for legacy suppression', () => {
  const event = {
    type: 'notification',
    title: 'Task',
    body: 'Check the result',
    notificationId: 'fixture'
  } as const
  expect(gatewayCoversPush({ ...event, source: 'agent-task-complete', agentState: 'done' })).toBe(
    true
  )
  expect(gatewayCoversPush({ ...event, source: 'plugin', gatewayTaskNotice: true })).toBe(true)
  expect(gatewayCoversPush({ ...event, source: 'plugin' })).toBe(false)
  expect(gatewayCoversPush({ ...event, source: 'terminal-bell' })).toBe(false)
  expect(
    gatewayCoversPush({
      ...event,
      source: 'plugin',
      gatewayTaskNotice: true,
      executionHost: 'runtime:other'
    })
  ).toBe(false)
})

it('suppresses both legacy task sources only for a currently enrolled gateway phone', () => {
  const root = mkdtempSync(join(tmpdir(), 'gateway-suppression-'))
  const runtime = new KnotportRuntimeService()
  const registry = new DeviceRegistry(root)
  const keypair = loadOrCreateE2EEKeypair(root)
  const delivery = new GatewayPushDelivery({
    runtime,
    registry,
    keypair,
    client: { send: vi.fn() },
    enabled: () => true,
    settings: () => undefined
  })
  try {
    vi.stubEnv('KNOTPORT_GATEWAY_SHADOW', '1')
    vi.stubEnv('KNOTPORT_GATEWAY_ALERTS', '1')
    const parent = registry.addDevice('Pairing', 'mobile')
    const { deviceId } = registry.forkDeviceKey(
      parent.deviceId,
      Buffer.from(nacl.sign.keyPair().publicKey).toString('base64'),
      'Phone'
    )
    registry.updateLastSeen(deviceId)
    const gatewayId = randomUUID()
    const target = {
      deviceId,
      registration: { registrationId: 'sample', expiresAt: Date.now() + 60000, filter: {} }
    }
    const notice = {
      type: 'notification',
      title: 'Task',
      body: 'Updated',
      notificationId: 'fixture'
    } as const
    const done = { ...notice, source: 'agent-task-complete', agentState: 'done' } as const
    const plugin = { ...notice, source: 'plugin', gatewayTaskNotice: true } as const
    setGatewayAlertSource(runtime, { pending: async () => [], acknowledge: async () => {} })
    delivery.start()
    expect(delivery.suppressLegacy(done, target)).toBe(false)
    expect(
      issueGatewayPhoneGrant(
        registry,
        deviceId,
        keypair.publicKeyB64,
        { schemaVersion: 1, sourceGatewayId: gatewayId, sequence: 0 },
        gatewayOwnerPrincipal(gatewayId, null),
        Date.now()
      )
    ).toBeDefined()
    expect(delivery.suppressLegacy(done, target)).toBe(true)
    expect(delivery.suppressLegacy(plugin, target)).toBe(true)
    expect(delivery.suppressLegacy({ ...notice, source: 'plugin' }, target)).toBe(false)
    registry.setGatewayGrant(deviceId, undefined)
    expect(delivery.suppressLegacy(plugin, target)).toBe(false)
  } finally {
    delivery.stop()
    setGatewayAlertSource(runtime, null)
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  }
})
