// A machine whose host key loads after its first hello (knotport serve starts its connector before its
// RPC server) says hello again at once, with the key, so teammates can hand messages off to it.
import { describe, expect, it, vi } from 'vitest'
import { GATEWAY_QUEUE_FEATURE } from '../../shared/gateway/gateway-network-v1'
import { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { pollClientHarness, SERVER_NOW, settle } from './connector-poll-client.test-fixture'
import { FAKE_BOT, fakeSeam } from './fake-connector-seam.test-fixture'

const h = pollClientHarness()

describe('the hello and the host key', () => {
  it('says a new hello carrying hostKey once the key is ready, and none while it is unchanged', async () => {
    const runtime = new KnotportRuntimeService()
    let key: string | null = null
    const { client } = h.startClient(fakeSeam(), undefined, (machine) => {
      machine.shareSend = {
        hostKey: () => key,
        deliver: async () => ({ outcome: 'accepted' })
      }
    })
    // As the connector install wires it: the key's arrival is a hello input.
    runtime.onBotShareHostKeyReady(() => client.sayChanged())
    await settle()
    expect(h.fake.hellos).toHaveLength(1)
    expect(h.fake.hellos[0]).not.toHaveProperty('hostKey')
    key = `${'A'.repeat(43)}=`
    runtime.notifyBotShareHostKeyReady()
    await settle()
    expect(h.fake.hellos).toHaveLength(2)
    expect(h.fake.hellos[1]).toMatchObject({ hostKey: key })
    runtime.notifyBotShareHostKeyReady()
    await settle()
    expect(h.fake.hellos).toHaveLength(2)
    client.stop()
  })
})

it('negotiates gateway routing without publishing the local bot roster, then releases a sealed delivery', async () => {
  h.fake.features = [GATEWAY_QUEUE_FEATURE]
  const publicKey = Buffer.alloc(32).toString('base64')
  const route = {
    schemaVersion: 1 as const,
    gatewayId: '00000000-0000-4000-8000-000000000003',
    encryptionKey: publicKey,
    alertSigningKey: publicKey
  }
  const release = vi.fn(async () => ({ outcome: 'accepted' as const }))
  const { client } = h.startClient(fakeSeam(), undefined, (machine) => {
    machine.botList = [FAKE_BOT]
    machine.gatewayOnly = () => true
    machine.gatewayRoute = () => route
    machine.gatewayCommand = release
  })
  try {
    await settle()
    expect(h.fake.hellos[0]).toMatchObject({
      features: expect.arrayContaining([GATEWAY_QUEUE_FEATURE])
    })
    expect(h.fake.hellos[0]).not.toHaveProperty('gateway')
    expect(h.fake.hellos.at(-1)).toMatchObject({ gateway: route })
    expect(h.fake.hellos.at(-1)).not.toHaveProperty('bots')
    const envelope = {
      schemaVersion: 1,
      gatewayId: route.gatewayId,
      deviceId: 'fixture-phone',
      grantId: '00000000-0000-4000-8000-000000000001',
      clientOperationKey: '00000000-0000-4000-8000-000000000002',
      submittedAt: SERVER_NOW - 1_000,
      expiresAt: SERVER_NOW + 30_000,
      dedupId: 'a'.repeat(64),
      ciphertext: Buffer.alloc(144).toString('base64')
    }
    h.poll([
      {
        kind: 'gateway_command',
        deliveryId: 'held-fixture',
        expiresAt: envelope.expiresAt,
        envelope
      }
    ])
    await settle()
    expect(release).toHaveBeenCalledExactlyOnceWith(envelope)
    expect(h.fake.acks).toContainEqual({
      deliveryId: 'held-fixture',
      step: 'done',
      result: { outcome: 'accepted' }
    })
  } finally {
    client.stop()
  }
})
