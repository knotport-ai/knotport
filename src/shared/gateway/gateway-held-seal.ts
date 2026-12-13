import { sha256 } from '@noble/hashes/sha256'
import type { PairedE2EEPrimitives } from '../remote-runtime/e2ee/paired-e2ee-primitives'
import {
  encodeDeviceProofMessage,
  verifyDeviceProof
} from '../remote-runtime/pairing/device-key-proof'
import {
  GatewayHeldBodySchema,
  GatewayHeldEnvelopeSchema,
  type GatewayHeldBody,
  type GatewayHeldEnvelope,
  type GatewayHeldHeader
} from './gateway-network-v1'

const KEY_BYTES = 32
const SIGNATURE_BYTES = 64

function concat(first: Uint8Array, second: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(first.length + second.length)
  bytes.set(first)
  bytes.set(second, first.length)
  return bytes
}

function hashText(text: string): Uint8Array {
  return sha256(new TextEncoder().encode(text))
}

export function gatewayHeldDedupId(
  header: Pick<GatewayHeldHeader, 'gatewayId' | 'deviceId' | 'clientOperationKey'>
): string {
  return Array.from(
    hashText(
      JSON.stringify([
        'knotport-gateway-dedup/v1',
        header.gatewayId,
        header.deviceId,
        header.clientOperationKey
      ])
    ),
    (byte) => byte.toString(16).padStart(2, '0')
  ).join('')
}

function transcript(hostKey: string, body: Uint8Array) {
  return sha256(concat(new TextEncoder().encode(hostKey), body))
}

export async function sealGatewayHeldCommand(
  primitives: PairedE2EEPrimitives,
  hostKey: string,
  input: GatewayHeldBody,
  sign: (message: Uint8Array) => Promise<Uint8Array>
): Promise<GatewayHeldEnvelope> {
  const { command, ...header } = GatewayHeldBodySchema.parse(input)
  const body = new TextEncoder().encode(JSON.stringify({ ...header, command }))
  const proof = await sign(encodeDeviceProofMessage('gateway-held', transcript(hostKey, body)))
  if (proof.length !== SIGNATURE_BYTES) {
    throw new Error('A gateway held command requires an Ed25519 signature')
  }
  const pair = primitives.generateKeyPair()
  const shared = primitives.deriveSharedKey(pair.secretKey, primitives.publicKeyFromBase64(hostKey))
  const ciphertext = primitives.sealLegacyBinary(concat(proof, body), shared)
  return GatewayHeldEnvelopeSchema.parse({
    ...header,
    ciphertext: primitives.encodeBase64(concat(pair.publicKey, ciphertext))
  })
}

export function openGatewayHeldCommand(
  primitives: PairedE2EEPrimitives,
  host: { secretKey: Uint8Array; publicKeyB64: string },
  envelope: GatewayHeldEnvelope,
  phoneKey: string
): GatewayHeldBody | null {
  try {
    const { ciphertext, ...header } = GatewayHeldEnvelopeSchema.parse(envelope)
    if (header.dedupId !== gatewayHeldDedupId(header)) {
      return null
    }
    const frame = primitives.decodeBase64(ciphertext)
    const shared = primitives.deriveSharedKey(host.secretKey, frame.subarray(0, KEY_BYTES))
    const plain = primitives.openLegacyBinary(frame.subarray(KEY_BYTES), shared)
    if (!plain || plain.length <= SIGNATURE_BYTES) {
      return null
    }
    const body = plain.subarray(SIGNATURE_BYTES)
    if (
      !verifyDeviceProof({
        devicePublicKeyB64: phoneKey,
        deviceProofB64: primitives.encodeBase64(plain.subarray(0, SIGNATURE_BYTES)),
        purpose: 'gateway-held',
        transcriptHashB64: primitives.encodeBase64(transcript(host.publicKeyB64, body))
      })
    ) {
      return null
    }
    const held = GatewayHeldBodySchema.parse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
    )
    const { command, ...insideHeader } = held
    return JSON.stringify(header) === JSON.stringify(insideHeader) &&
      command.targetGatewayId === header.gatewayId &&
      command.clientOperationKey === header.clientOperationKey &&
      command.expiresAt === header.expiresAt
      ? held
      : null
  } catch {
    return null
  }
}
