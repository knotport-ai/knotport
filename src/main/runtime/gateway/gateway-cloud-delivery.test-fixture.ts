import { randomUUID } from 'node:crypto'
import nacl from 'tweetnacl'
import { vi } from 'vitest'
import {
  GatewayAccountEnrollmentSchema,
  GatewayAccountLeaseRequestSchema,
  GatewayAccountRoutedEnvelopeSchema
} from '../../../shared/gateway/gateway-account-v1'
import type { GatewayCloudDescriptor } from '../../../shared/gateway/gateway-cloud-v1'
import { GatewaySignedAlertSchema } from '../../../shared/gateway/gateway-network-v1'
import { verifyGatewayAlertProof } from '../../../shared/gateway/gateway-alert-proof'
import { GatewayAccountClient } from './gateway-account-client'
import { gatewayAlertSigner } from './gateway-alert-signature'
import { GatewayCloudEnrollment } from './gateway-cloud-enrollment'
import type { GatewayCloudState } from './gateway-cloud-store'

const origin = 'https://gateway-account.example.test'
export const FIXTURE_CLOCK = 1_800_000_000_000
export const FIXTURE_ACCOUNT = 'fixture-owner'

export function fakeGatewayAccount(now: () => number) {
  const gateways = new Map<
    string,
    {
      gatewayId: string
      credential: string
      publicKey: string
      displayLabel: string
      leaseUntil: number
      routeId: string | null
    }
  >()
  const envelopes = new Map<
    string,
    {
      from: string
      to: string
      receipt: { envelopeId: string; expiresAt: number; held: boolean }
      envelope: unknown
    }
  >()
  const alerts = new Map<string, string>()
  const alertSubmissions: { by: string; wire: string }[] = []
  const unavailableAlertSubmitters = new Set<string>()
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url)).pathname
    const headers = new Headers(init?.headers)
    const token = headers.get('Authorization')?.slice('Bearer '.length)
    const gateway = gateways.get(token ?? '')
    const method = init?.method
    const body = typeof init?.body === 'string' ? init.body : ''
    if (path === '/v1/cloud/phone/gateways' && token === 'fixture-owner') {
      if (method === 'POST') {
        const { gatewayId, publicKey, displayLabel } = GatewayAccountEnrollmentSchema.parse(
          JSON.parse(body)
        )
        const credential = `kpg_${randomUUID().replaceAll('-', '')}`
        gateways.set(credential, {
          gatewayId,
          credential,
          publicKey,
          displayLabel,
          routeId: null,
          leaseUntil: 0
        })
        return Response.json({ gatewayId, credential }, { status: 201 })
      }
      return Response.json(
        [...gateways.values()].map((row) => ({
          gatewayId: row.gatewayId,
          publicKey: row.publicKey,
          displayLabel: row.displayLabel,
          reachable: row.leaseUntil > now(),
          routeId: row.routeId,
          lastSeenAt: row.leaseUntil ? row.leaseUntil - 45_000 : null,
          leaseUntil: row.leaseUntil || null
        }))
      )
    }
    if (
      path.startsWith('/v1/cloud/phone/gateways/') &&
      token === 'fixture-owner' &&
      method === 'DELETE'
    ) {
      const revokedId = path.split('/').at(-1)
      const revoked = [...gateways.values()].find((entry) => entry.gatewayId === revokedId)
      if (revoked) {
        gateways.delete(revoked.credential)
      }
      for (const entry of envelopes.values()) {
        if (entry.to === revokedId || entry.from === revokedId) {
          entry.receipt.held = false
        }
      }
      return new Response(null, { status: 204 })
    }
    if (!gateway) {
      return new Response(null, { status: 401 })
    }
    if (path.endsWith('/lease')) {
      gateway.routeId = GatewayAccountLeaseRequestSchema.parse(JSON.parse(body)).routeId
      gateway.leaseUntil = now() + 45_000
      return Response.json({
        gatewayId: gateway.gatewayId,
        lastSeenAt: now(),
        leaseUntil: gateway.leaseUntil
      })
    }
    if (path.endsWith('/alert-intents')) {
      const signed = GatewaySignedAlertSchema.parse(JSON.parse(body))
      const source = [...gateways.values()].find(
        (entry) => entry.gatewayId === signed.intent.installationId
      )
      if (!source || !verifyGatewayAlertProof(signed, source.publicKey)) {
        return new Response(null, { status: 401 })
      }
      alertSubmissions.push({ by: gateway.gatewayId, wire: body })
      if (unavailableAlertSubmitters.has(gateway.gatewayId)) {
        return new Response(null, { status: 503 })
      }
      if (signed.intent.freshUntil <= now()) {
        return Response.json('expired')
      }
      const exists = alerts.has(signed.intent.eventId)
      if (!exists) {
        alerts.set(signed.intent.eventId, body)
      }
      return Response.json(exists ? 'duplicate' : 'recorded')
    }
    if (path.endsWith('/envelopes') && method === 'POST') {
      const { recipient, ...envelope } = GatewayAccountRoutedEnvelopeSchema.parse(JSON.parse(body))
      const operation = `${gateway.gatewayId}:${envelope.clientOperationKey}`
      const seen = envelopes.get(operation)
      if (seen) {
        return JSON.stringify(seen.envelope) === JSON.stringify(envelope)
          ? Response.json(seen.receipt)
          : new Response(null, { status: 409 })
      }
      const receipt = { envelopeId: randomUUID(), expiresAt: envelope.expiresAt, held: true }
      envelopes.set(operation, {
        from: gateway.gatewayId,
        to: recipient.id,
        receipt,
        envelope
      })
      return Response.json(receipt)
    }
    if (path.endsWith('/envelopes')) {
      return Response.json(
        [...envelopes.values()]
          .filter(
            (entry) =>
              entry.to === gateway.gatewayId &&
              entry.receipt.held &&
              entry.receipt.expiresAt > now()
          )
          .map(({ receipt, envelope }) => ({ envelopeId: receipt.envelopeId, envelope }))
      )
    }
    const envelopeId = path.split('/').at(-2)
    const entry = [...envelopes.values()].find(
      (envelope) => envelope.receipt.envelopeId === envelopeId && envelope.to === gateway.gatewayId
    )
    if (entry) {
      entry.receipt.held = false
    }
    return new Response(null, { status: entry ? 204 : 404 })
  })
  const client = (token: string) => new GatewayAccountClient(origin, token, fetcher)
  return {
    client,
    owner: client('fixture-owner'),
    envelopes,
    alerts,
    alertSubmissions,
    unavailableAlertSubmitters,
    fetcher
  }
}

export function testGateway(
  description: string,
  account: ReturnType<typeof fakeGatewayAccount>,
  now: () => number,
  identity: { keypair: ReturnType<typeof nacl.box.keyPair>; gatewayId: string } = {
    keypair: nacl.box.keyPair(),
    gatewayId: randomUUID()
  }
) {
  const { keypair, gatewayId } = identity
  const key = { ...keypair, publicKeyB64: Buffer.from(keypair.publicKey).toString('base64') }
  const descriptor: GatewayCloudDescriptor = {
    schemaVersion: 1,
    gatewayId,
    displayLabel: description,
    encryptionKey: key.publicKeyB64,
    alertSigningKey: gatewayAlertSigner(key.secretKey).signingKey
  }
  let state: GatewayCloudState | null = null
  const enrollment = () =>
    new GatewayCloudEnrollment({
      store: {
        read: async () => state,
        write: async (next) => {
          state = next
        }
      },
      descriptor: async () => descriptor,
      key,
      now,
      changed() {},
      ownerCall: (call) => call(account.owner, FIXTURE_ACCOUNT)
    })
  return { descriptor, key, enrollment }
}
