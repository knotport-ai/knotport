import nacl from 'tweetnacl'
import { decodeCanonicalBase64 } from '../remote-runtime/pairing/device-key-proof'
import { GatewaySignedAlertSchema, type GatewayAlertIntent } from './gateway-network-v1'

export function gatewayAlertProofBytes(intent: GatewayAlertIntent): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify([
      'knotport-gateway-alert/v1',
      intent.schemaVersion,
      intent.installationId,
      intent.eventId,
      intent.alertClass,
      intent.freshUntil,
      intent.collapseId
    ])
  )
}

/** The key comes from the authenticated gateway probe or the account's installation record. */
export function verifyGatewayAlertProof(raw: unknown, expectedKey: string): boolean {
  const parsed = GatewaySignedAlertSchema.safeParse(raw)
  if (!parsed.success || parsed.data.signingKey !== expectedKey) {
    return false
  }
  const key = decodeCanonicalBase64(expectedKey, 32)
  const proof = decodeCanonicalBase64(parsed.data.signature, 64)
  return (
    !!key &&
    !!proof &&
    nacl.sign.detached.verify(gatewayAlertProofBytes(parsed.data.intent), proof, key)
  )
}
