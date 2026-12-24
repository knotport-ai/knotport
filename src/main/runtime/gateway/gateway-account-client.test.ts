import { expect, it, vi } from 'vitest'
import { GatewayAccountClient } from './gateway-account-client'
import { gatewayAlertSigner } from './gateway-alert-signature'
import { gatewayHeldDedupId } from '../../../shared/gateway/gateway-held-seal'
import { verifyGatewayAlertProof } from '../../../shared/gateway/gateway-alert-proof'

const origin = 'https://account.example.test'
const gatewayId = '00000000-0000-4000-8000-000000000001'
const eventId = '00000000-0000-4000-8000-000000000002'
const envelopeId = '00000000-0000-4000-8000-000000000003'
const clientOperationKey = '00000000-0000-4000-8000-000000000004'
const time = 1_800_000_000_000

it('uses the phone-delivery enrollment, lease, alert and inbox wire shapes', async () => {
  const signer = gatewayAlertSigner(new Uint8Array(32).fill(23))
  const credential = `kpg_${'a'.repeat(32)}`
  const enrollment = { gatewayId, publicKey: signer.signingKey, displayLabel: 'Fixture Mac' }
  const lease = { gatewayId, lastSeenAt: time, leaseUntil: time + 45_000 }
  const directory = [{ ...enrollment, reachable: true, routeId: 'fixture-route', ...lease }]
  const header = { gatewayId, clientOperationKey, deviceId: 'fixture-paired-phone' }
  const envelope = {
    schemaVersion: 1,
    ...header,
    grantId: eventId,
    submittedAt: time,
    expiresAt: time + 30_000,
    dedupId: gatewayHeldDedupId(header),
    ciphertext: Buffer.alloc(144, 42).toString('base64')
  }
  const intent = signer.sign({
    schemaVersion: 1,
    installationId: gatewayId,
    eventId,
    collapseId: eventId,
    alertClass: 'completed',
    freshUntil: time + 60_000
  })
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ gatewayId, credential }, { status: 201 }))
    .mockResolvedValueOnce(Response.json(directory))
    .mockResolvedValueOnce(Response.json(lease))
    .mockResolvedValueOnce(Response.json([{ envelopeId, envelope }]))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json('duplicate'))
  const owner = new GatewayAccountClient(origin, 'fixture-owner-token', transport)
  expect(await owner.enroll(enrollment)).toEqual({ gatewayId, credential })
  expect(await owner.directory()).toEqual(directory)
  const host = new GatewayAccountClient(origin, credential, transport)
  expect(await host.renew('fixture-route')).toEqual(lease)
  expect(await host.inbox()).toEqual([{ envelopeId, envelope }])
  await host.acknowledge(envelopeId)
  await host.cancel(envelopeId)
  expect(await host.alert(intent)).toBe('duplicate')
  expect(verifyGatewayAlertProof(intent, signer.signingKey)).toBe(true)
  expect(
    transport.mock.calls.map(([url, request]) => [String(url), request?.method, request?.body])
  ).toEqual([
    [`${origin}/v1/cloud/phone/gateways`, 'POST', JSON.stringify(enrollment)],
    [`${origin}/v1/cloud/phone/gateways`, 'GET', undefined],
    [`${origin}/v1/cloud/gateway/lease`, 'PUT', JSON.stringify({ routeId: 'fixture-route' })],
    [`${origin}/v1/cloud/gateway/envelopes`, 'GET', undefined],
    [`${origin}/v1/cloud/gateway/envelopes/${envelopeId}/ack`, 'POST', undefined],
    [`${origin}/v1/cloud/gateway/envelopes/${envelopeId}`, 'DELETE', undefined],
    [`${origin}/v1/cloud/gateway/alert-intents`, 'POST', JSON.stringify(intent)]
  ])
  expect(transport.mock.calls[2]?.[1]?.headers).toMatchObject({
    Authorization: `Bearer ${credential}`
  })
})

it('reports one integer for the phone badge and can take it back', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => new Response(null, { status: 204 }))
  const owner = new GatewayAccountClient(origin, 'fixture-owner-token', transport)
  await owner.reportHostBadge(3)
  await owner.withdrawHostBadge()
  expect(
    transport.mock.calls.map(([url, request]) => [String(url), request?.method, request?.body])
  ).toEqual([
    [`${origin}/v1/cloud/account/host-badge-count`, 'PUT', JSON.stringify({ count: 3 })],
    [`${origin}/v1/cloud/account/host-badge-count`, 'DELETE', undefined]
  ])
})
