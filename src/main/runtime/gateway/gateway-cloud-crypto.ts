import { createHash, hkdfSync } from 'node:crypto'
import nacl from 'tweetnacl'
import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { NODE_PAIRED_E2EE_PRIMITIVES as crypto } from '../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import {
  GatewayCloudDescriptorSchema,
  GatewayPeerBodySchema,
  GatewayPeerHeaderSchema,
  type GatewayCloudChallenge,
  type GatewayCloudDescriptor,
  type GatewayPeerBody,
  type GatewayPeerHeader
} from '../../../shared/gateway/gateway-cloud-v1'
import {
  gatewayAccountId,
  gatewayAccountTime,
  type GatewayAccountOpaqueEnvelope,
  type GatewayAccountRoutedEnvelope
} from '../../../shared/gateway/gateway-account-v1'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import { gatewayAlertSigner } from './gateway-alert-signature'

const bytes = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8')
const boxWire = lazyZodSchema(() => z.object({ proof: z.string(), wire: z.string() }).strict())

export function readGatewayPeerJson(wire: string): unknown {
  try {
    return JSON.parse(wire)
  } catch {
    return null
  }
}

export function gatewayCloudDigest(value: readonly unknown[]): string {
  return createHash('sha256').update(bytes(value)).digest('hex')
}

function verify(proof: string, wire: Uint8Array, signingKey: string): boolean {
  const signature = Buffer.from(proof, 'base64')
  const publicKey = Buffer.from(signingKey, 'base64')
  return (
    signature.length === 64 &&
    publicKey.length === 32 &&
    nacl.sign.detached.verify(wire, signature, publicKey)
  )
}

function sharedKey(secret: Uint8Array, publicKey: Uint8Array): Uint8Array {
  if (nacl.scalarMult(secret, publicKey).every((byte) => byte === 0)) {
    throw new Error('The gateway encryption key is invalid.')
  }
  return crypto.deriveSharedKey(secret, publicKey)
}

function seal(key: string, plaintext: Buffer, nonce: Buffer, ephemeralSecret?: Buffer): string {
  const sender = ephemeralSecret
    ? nacl.box.keyPair.fromSecretKey(ephemeralSecret)
    : crypto.generateKeyPair()
  const shared = sharedKey(sender.secretKey, crypto.publicKeyFromBase64(key))
  return Buffer.concat([
    sender.publicKey,
    nonce,
    nacl.secretbox(plaintext, nonce, shared)
  ]).toString('base64')
}

function open(key: E2EEKeypair, ciphertext: string) {
  const frame = Buffer.from(ciphertext, 'base64')
  if (frame.length <= 72) {
    return null
  }
  const shared = sharedKey(key.secretKey, frame.subarray(0, 32))
  const plaintext = nacl.secretbox.open(frame.subarray(56), frame.subarray(32, 56), shared)
  const parsed = boxWire.safeParse(
    plaintext ? JSON.parse(Buffer.from(plaintext).toString('utf8')) : null
  )
  return parsed.success ? parsed.data : null
}

function challengeWire(challenge: Omit<GatewayCloudChallenge, 'signature'>): Buffer {
  const { gatewayId, displayLabel, encryptionKey, alertSigningKey } = challenge.descriptor
  return bytes([
    'knotport-gateway-challenge/v1',
    gatewayId,
    displayLabel,
    encryptionKey,
    alertSigningKey,
    challenge.nonce,
    challenge.expiresAt
  ])
}

export function signGatewayChallenge(
  input: Omit<GatewayCloudChallenge, 'signature'>,
  key: E2EEKeypair
): GatewayCloudChallenge {
  return { ...input, signature: gatewayAlertSigner(key.secretKey).signBytes(challengeWire(input)) }
}

export function verifyGatewayChallenge(challenge: GatewayCloudChallenge): boolean {
  return verify(challenge.signature, challengeWire(challenge), challenge.descriptor.alertSigningKey)
}

export const GatewayEnrollmentBodySchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(1),
      accountId: z.string().min(1).max(512),
      gateway: GatewayCloudDescriptorSchema,
      owner: GatewayCloudDescriptorSchema,
      credential: z.string().regex(/^kpg_[A-Za-z0-9_-]{16,96}$/),
      linkId: gatewayAccountId(),
      nonce: gatewayAccountId(),
      expiresAt: gatewayAccountTime()
    })
    .strict()
)
export type GatewayEnrollmentBody = z.infer<typeof GatewayEnrollmentBodySchema>

export function sealGatewayEnrollment(body: GatewayEnrollmentBody, owner: E2EEKeypair): string {
  const wire = JSON.stringify(GatewayEnrollmentBodySchema.parse(body))
  const proof = gatewayAlertSigner(owner.secretKey).signBytes(
    bytes(['knotport-gateway-enrollment/v1', wire])
  )
  return seal(body.gateway.encryptionKey, bytes({ wire, proof }), Buffer.from(nacl.randomBytes(24)))
}

export function openGatewayEnrollment(
  ciphertext: string,
  key: E2EEKeypair,
  ownerKey: string
): GatewayEnrollmentBody | null {
  try {
    const payload = open(key, ciphertext)
    return payload &&
      verify(payload.proof, bytes(['knotport-gateway-enrollment/v1', payload.wire]), ownerKey)
      ? GatewayEnrollmentBodySchema.parse(JSON.parse(payload.wire))
      : null
  } catch {
    return null
  }
}

function peerTranscript(header: GatewayPeerHeader, wire: string) {
  return [
    'knotport-gateway-forward/v1',
    header.sourceGatewayId,
    header.recipientGatewayId,
    header.linkId,
    header.operationId,
    header.expiresAt,
    wire
  ] as const
}

export function sealGatewayPeer(
  header: GatewayPeerHeader,
  body: GatewayPeerBody,
  key: E2EEKeypair,
  peer: GatewayCloudDescriptor
): GatewayAccountRoutedEnvelope {
  const wire = JSON.stringify({
    header: GatewayPeerHeaderSchema.parse(header),
    body: GatewayPeerBodySchema.parse(body)
  })
  const message = bytes(peerTranscript(header, wire))
  const proof = gatewayAlertSigner(key.secretKey).signBytes(message)
  // The queue rejects changed bytes for an operation. Use separate keyed derivation domains for a retry's box key and nonce.
  const seed = Buffer.from(
    hkdfSync(
      'sha256',
      key.secretKey,
      createHash('sha256').update(message).digest(),
      'knotport-gateway-forward-box/v1',
      56
    )
  )
  const nonce = seed.subarray(32)
  return {
    schemaVersion: 1,
    recipient: { kind: 'gateway', id: peer.gatewayId },
    clientOperationKey: header.operationId,
    expiresAt: header.expiresAt,
    dedupId: gatewayCloudDigest(['knotport-gateway-carrier/v1', header.linkId, header.operationId]),
    ciphertext: seal(peer.encryptionKey, bytes({ wire, proof }), nonce, seed.subarray(0, 32))
  }
}

export function openGatewayPeer(
  envelope: GatewayAccountOpaqueEnvelope,
  key: E2EEKeypair,
  signingKey: (sourceId: string, linkId: string) => string | undefined
): { header: GatewayPeerHeader; body: GatewayPeerBody } | null {
  try {
    const payload = open(key, envelope.ciphertext)
    if (!payload) {
      return null
    }
    const { header, body } = z
      .object({ header: GatewayPeerHeaderSchema, body: GatewayPeerBodySchema })
      .parse(JSON.parse(payload.wire))
    const expected = signingKey(header.sourceGatewayId, header.linkId)
    return expected &&
      header.operationId === envelope.clientOperationKey &&
      header.expiresAt === envelope.expiresAt &&
      envelope.dedupId ===
        gatewayCloudDigest(['knotport-gateway-carrier/v1', header.linkId, header.operationId]) &&
      verify(payload.proof, bytes(peerTranscript(header, payload.wire)), expected)
      ? { header, body }
      : null
  } catch {
    return null
  }
}
